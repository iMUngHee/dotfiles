-- One picture in one buffer: what part of it the window shows, its keys and its files. Only that part
-- is sent to the terminal, so a large photo stays quick.
local files = require("utils.image_view.files")
local geometry = require("utils.image_view.geometry")
local gif = require("utils.image_view.gif")
local magick = require("utils.image_view.magick")
local pixels = require("utils.image_view.pixels")
local placeholder = require("utils.image_view.placeholder")
local player = require("utils.image_view.player")

local M = {}

M.SCHEME = "image://"
local ZOOM_STEP = 1.25
local MAX_SCALE = 32
local PAN_STEP = 1 / 8
-- An SVG is decoded larger than it is shown, so that the first zoom steps stay sharp.
local VECTOR_DETAIL = 4
local VECTOR_MAX_SIDE = 8192
-- A larger file is left to ImageMagick, which shows its first frame.
local GIF_MAX_BYTES = 2 ^ 28
local POLL_MS = 500
local SMOOTH_AFTER_MS = 120
local BACKDROPS = { "checker", "white", "black" }
local KEYS = "+ - zoom  0 fit  1 100%  hjkl move  n p next/prev  b backdrop  o open"

---@class ImageView.View
---@field buf integer
---@field path string
---@field bare? boolean the window belongs to a file finder: no title line and no keys
---@field terminal ImageView.Terminal
---@field painter? ImageView.Painter nil until the terminal is known
---@field id integer picture id in the terminal
---@field link string path under which ImageMagick opens the file
---@field source? string the same with the reader for it, such as "png:<link>"
---@field position? string place among the pictures of the folder
---@field scale? number screen pixels per image pixel, nil to fit the window
---@field center? ImageView.Point
---@field backdrop integer
---@field info? ImageView.Info
---@field copy? ImageView.Copy
---@field stamp integer counts the versions of the file
---@field frame? ImageView.Frame
---@field loading? integer version whose size is being read
---@field known? ImageView.Info size of the last version that could be read
---@field decoding? string version of the copy that is being made
---@field player? ImageView.Player for a GIF
---@field paused? boolean
---@field job? ImageView.Job what the window should show
---@field shown? string names what it shows
---@field layout? string names the cells of the buffer
---@field busy? boolean ImageMagick is drawing
---@field wanted? ImageView.Job drawn after that
---@field timer? uv.uv_timer_t
---@field files integer counts the files written for the terminal
---@field drag? {at: ImageView.Point, center: ImageView.Point}
---@field poll? uv.uv_fs_poll_t
---@field closed? boolean
local View = {}
View.__index = View

---@class ImageView.Job
---@field look string names the picture that it draws
---@field frame ImageView.Frame
---@field grid ImageView.Grid

local last_id = 0

---Unique among the pictures of this Neovim, and most likely among those of others in the same
---terminal: the upper 10 bits come from the process, snacks.nvim counts up from 0 below them.
local function new_id()
  last_id = last_id + 1
  local pid = vim.fn.getpid()
  local instance = bit.band(bit.bxor(pid, bit.rshift(pid, 5), bit.rshift(pid, 10)), 0x3FF)
  return bit.bor(bit.lshift(instance, 14), 0x2000 + last_id % 0x2000)
end

---@param opts {buf: integer, path: string, bare?: boolean, terminal: ImageView.Terminal}
---@return ImageView.View
function M.new(opts)
  local self = setmetatable(opts, View) --[[@as ImageView.View]]
  self.id, self.backdrop, self.stamp, self.files = new_id(), 1, 1, 0
  self.link = vim.fs.joinpath(files.own_dir("cache"), self.id .. "-link")
  if not self.bare then
    self:set_keys()
  end
  return self
end

---Shows the picture and follows its file.
---@param painter ImageView.Painter
function View:open(painter)
  self.painter = painter
  files.make_dirs()
  self:watch()
  self:refresh()
end

-- Window --------------------------------------------------------------------------------------

---@return integer[] windows of this tab page that show the buffer
function View:windows()
  return vim.tbl_filter(function(win)
    return vim.api.nvim_win_get_buf(win) == self.buf
  end, vim.api.nvim_tabpage_list_wins(0))
end

---Cells that every window showing the buffer has. The buffer has one layout for all of them.
---@return ImageView.Grid?
function View:grid()
  local grid
  local last_row = vim.o.lines - self.painter.rows_kept
  for _, win in ipairs(self:windows()) do
    local info = vim.fn.getwininfo(win)[1]
    grid = grid or { cols = placeholder.MAX, rows = placeholder.MAX }
    grid.cols = math.min(grid.cols, info.width - info.textoff)
    grid.rows = math.min(grid.rows, info.height, last_row + 1 - info.winrow - info.winbar)
  end
  return grid and grid.cols > 0 and grid.rows > 0 and grid or nil
end

local WINDOW_OPTIONS = {
  number = false,
  relativenumber = false,
  signcolumn = "no",
  foldcolumn = "0",
  statuscolumn = "",
  colorcolumn = "",
  cursorline = false,
  cursorcolumn = false,
  list = false,
  spell = false,
  wrap = false,
  scrolloff = 0,
  sidescrolloff = 0,
}

function View:style_windows()
  for _, win in ipairs(vim.fn.win_findbuf(self.buf)) do
    for name, value in pairs(WINDOW_OPTIONS) do
      vim.wo[win][0][name] = value
    end
    local title = not self.bare and self:title() or ""
    if vim.wo[win][0].winbar ~= title then
      vim.wo[win][0].winbar = title
    end
  end
end

---Reading a folder of thousands of files takes too long to do it for every step of a held key.
function View:find_position()
  local names = files.siblings(self.path)
  local index = vim.fn.index(names, vim.fs.basename(self.path))
  self.position = index >= 0 and ("%d/%d"):format(index + 1, #names) or nil
end

---@return string
function View:title()
  local parts, keys = {}, KEYS
  if self.info then
    parts[#parts + 1] = ("%s %d×%d"):format(self.info.format, self.info.w, self.info.h)
  end
  if self.frame then
    parts[#parts + 1] = ("%d%%"):format(math.floor(self.frame.scale * 100 + 0.5))
  end
  parts[#parts + 1] = self.position
  if self.player and self.player.gif.frames > 1 then
    keys = (self.paused and "Enter play  " or "Enter pause  ") .. keys
  end
  local function plain(text)
    return (text:gsub("%%", "%%%%"))
  end
  return " " .. plain(table.concat(parts, "  ")) .. "  %=%#Comment#" .. plain(keys) .. " %<"
end

local function set_lines(buf, lines)
  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modifiable = false
  vim.bo[buf].modified = false
end

---Cells above and to the left of a picture, which is centered in the window.
---@param job ImageView.Job
---@return integer top
---@return integer left
function View.margins(job)
  return math.floor((job.grid.rows - job.frame.rows) / 2), math.floor((job.grid.cols - job.frame.cols) / 2)
end

---Gives the buffer a blank line for every row of the window.
---@param job ImageView.Job
---@return boolean changed
function View:lay_out(job)
  local frame, grid = job.frame, job.grid
  local layout = table.concat({ frame.cols, frame.rows, grid.cols, grid.rows }, " ")
  if layout == self.layout then
    return false
  end
  self.layout = layout
  local lines = {}
  for row = 1, grid.rows do
    lines[row] = ""
  end
  set_lines(self.buf, lines)
  for _, win in ipairs(vim.fn.win_findbuf(self.buf)) do
    vim.api.nvim_win_call(win, function()
      vim.fn.winrestview({ topline = 1, lnum = 1, col = 0, leftcol = 0 })
    end)
  end
  return true
end

---@param text string
function View:message(text)
  self:hide()
  local lines = { "" }
  for line in vim.gsplit(vim.fs.basename(self.path) .. "\n" .. text, "\n") do
    lines[#lines + 1] = "  " .. line
  end
  if not self.bare then
    lines[#lines + 1] = "  Press o to open it in the system viewer."
  end
  set_lines(self.buf, lines)
end

-- Drawing -------------------------------------------------------------------------------------

---Scale at which the whole picture is visible. A small bitmap keeps its size, an SVG has none.
---@param grid ImageView.Grid
---@return number
function View:fit_scale(grid)
  local cell = self.terminal.cell()
  return geometry.fit(self.info, grid, cell, not self.info.vector and math.max(1, cell.scale) or nil)
end

---Works out what the window should show and draws it unless it is there already.
function View:refresh()
  local grid = self.painter and not self.closed and self:grid() or nil
  if not grid then
    return self:out_of_sight()
  end
  if not self.info then
    self:style_windows()
    return self:load()
  end
  local fit = self:fit_scale(grid)
  if self.scale and self.scale <= fit then
    self.scale = nil
  end
  local center = self.center or { x = self.info.w / 2, y = self.info.h / 2 }
  local frame = geometry.frame(self.info, grid, self.terminal.cell(), self.scale or fit, center)
  self.frame, self.center = frame, frame.center
  self:style_windows()
  -- stylua: ignore
  local look = table.concat({
    self.stamp, self.backdrop, grid.cols, grid.rows, frame.cols, frame.rows, frame.x, frame.y, frame.w, frame.h,
  }, " ")
  self.job = { look = look, frame = frame, grid = grid }
  if look ~= self.shown then
    self:draw(self.job)
  end
  if self.player and not self.paused then
    self.player:play()
  end
end

function View:out_of_sight()
  if self.player then
    self.player:pause()
  end
  -- A file finder keeps every preview it made. The terminal's picture memory is limited, and it would
  -- drop some of them without notice.
  if self.bare and self.shown and #vim.fn.win_findbuf(self.buf) == 0 then
    self:hide()
  end
end

---Takes the picture out of the terminal and its cells out of the buffer.
function View:hide()
  self.shown, self.layout = nil, nil
  if self.painter then
    self.painter:hide(self)
  end
end

---Draws the picture again after the terminal has lost it.
function View:restore()
  self.shown, self.layout = nil, nil
  if self.painter then
    self.painter:lost()
  end
  self:refresh()
end

function View:recolor()
  if self.painter then
    self.painter:recolor(self)
  end
end

---Gives ImageMagick the file under a plain name: it takes brackets, braces and percent signs for
---patterns, and would show "photo 1.png" for "photo [1].png".
function View:make_link()
  -- One may be left of a crashed session that had the same process id.
  vim.fs.rm(self.link, { force = true })
  -- ImageMagick finds nothing in a linked PNG on Windows, where links also need special rights.
  local make = vim.fn.has("win32") == 1 and vim.uv.fs_copyfile or vim.uv.fs_symlink
  make(self.path, self.link)
end

---Reads the size of the picture. A file that is being rewritten keeps its last good picture.
function View:load()
  if self.loading == self.stamp then
    return
  end
  self.loading = self.stamp
  local stat = vim.uv.fs_stat(self.path)
  if not stat then
    return self:failed("There is no such file.")
  end
  local reader = magick.reader(self.path)
  if not reader then
    return self:failed("This file is no picture, or of a kind that is not shown here.")
  end
  if not self.bare then
    self:find_position()
  end
  if reader == "gif" and self.painter.plays and stat.size <= GIF_MAX_BYTES and self:load_gif() then
    return
  end
  self:make_link()
  self.source = reader .. ":" .. self.link
  local stamp = self.stamp
  magick.identify(self.source, function(err, info)
    if self.closed or stamp ~= self.stamp then
      return
    elseif err then
      return self:failed(err)
    end
    self:loaded(info)
  end)
end

---@return boolean
function View:load_gif()
  local file = io.open(self.path, "rb")
  local animation = file and gif.open(file:read("*a"))
  if file then
    file:close()
  end
  if not animation then
    return false
  end
  if self.paused == nil then
    -- Frames would fill a slow connection.
    self.paused = self.terminal.remote()
  end
  self.player = player.new(animation, function()
    if #self:windows() == 0 then
      return self:out_of_sight()
    end
    self:draw(self.job)
  end)
  self:loaded({ format = "GIF", w = animation.w, h = animation.h, alpha = true, vector = false })
  return true
end

---@param info ImageView.Info
function View:loaded(info)
  if self.known and (self.known.w ~= info.w or self.known.h ~= info.h) then
    self.scale, self.center = nil, nil
  end
  self.info, self.known = info, info
  self:refresh()
end

---@param err string
function View:failed(err)
  if not self.shown then
    self:message(err)
  end
end

---@param job ImageView.Job
function View:draw(job)
  if self.player then
    return self:draw_frame(job)
  elseif self.scale and not self.copy then
    return self:decode(job.grid)
  elseif not self.scale or self.terminal.remote() then
    return self:smooth(job)
  end
  local crop = geometry.crop(job.frame, self.copy)
  local raster = self:raster(job, self.copy.detail)
  local out = self:next_file()
  if pixels.cut(self.copy, crop, raster, out) then
    self:show(job, { path = out }, raster)
  end
  if crop.w == raster.inner.w and crop.h == raster.inner.h then
    return
  end
  self.timer = self.timer or assert(vim.uv.new_timer())
  self.timer:start(
    SMOOTH_AFTER_MS,
    0,
    vim.schedule_wrap(function()
      if self.job.look == job.look and not self.closed then
        self:smooth(job)
      end
    end)
  )
end

---Draws the present frame of a GIF.
---@param job ImageView.Job
function View:draw_frame(job)
  local animation = self.player.gif
  local crop = geometry.crop(job.frame, { path = "", w = animation.w, h = animation.h, detail = 1 })
  local raster = self:raster(job, 1)
  self:show(job, { data = pixels.paint(animation, crop, raster, BACKDROPS[self.backdrop]) }, raster)
end

---@param job ImageView.Job
---@param detail number pixels available per image pixel
---@return ImageView.Raster
function View:raster(job, detail)
  return geometry.raster(job.frame, self.terminal.cell(), self.painter.exact and math.huge or detail)
end

---Draws with ImageMagick, one picture at a time. Of what was asked for meanwhile the last counts.
---@param job ImageView.Job
function View:smooth(job)
  if self.busy then
    self.wanted = job
    return
  elseif not self.info or (self.scale and not self.copy) then
    return -- The file has changed. It is drawn again when its new size is known.
  end
  self.busy = true
  local out = self:next_file()
  local raster = self:raster(job, self.scale and self.copy.detail or math.huge)
  local function done(err)
    local wanted = self.wanted
    self.busy, self.wanted = false, nil
    if self.closed then
      return files.remove(self.id)
    elseif job.look == self.job.look then
      if err then
        return self:failed(err)
      end
      return self:show(job, { path = out }, raster)
    elseif wanted and wanted.look == self.job.look then
      self:smooth(wanted)
    end
  end
  local target = self.painter.format .. ":" .. out
  if self.scale then
    magick.part(self.copy, geometry.crop(job.frame, self.copy), raster, target, done)
  else
    magick.whole(self.info, self.source, job.frame.scale, BACKDROPS[self.backdrop], raster, target, done)
  end
end

---@param job ImageView.Job
---@param source ImageView.Source
---@param raster ImageView.Raster
function View:show(job, source, raster)
  self.painter:show(self, job, source, raster)
  self.shown = job.look
end

---Decodes the whole picture for the first zoom step, which is drawn when it is ready.
---@param grid ImageView.Grid
function View:decode(grid)
  local version = self.stamp .. "-" .. self.backdrop
  if self.decoding == version then
    return
  end
  self.decoding = version
  local info, scale = self.info, 1
  if info.vector then
    local side = math.max(info.w, info.h)
    scale = math.min(VECTOR_MAX_SIDE / side, math.max(1, self:fit_scale(grid) * VECTOR_DETAIL))
  end
  local out = vim.fs.joinpath(files.own_dir("cache"), ("%d-%s.copy"):format(self.id, version))
  magick.decode(info, self.source, out, scale, BACKDROPS[self.backdrop], function(err, copy)
    if self.closed then
      return files.remove(self.id)
    elseif self.decoding ~= version then
      return vim.fs.rm(out, { force = true })
    end
    self.decoding = nil
    if err then
      vim.notify(err, vim.log.levels.WARN)
      return self:fit()
    end
    self.copy = copy
    self:refresh()
  end)
end

function View:drop_copy()
  if self.copy then
    vim.fs.rm(self.copy.path, { force = true })
  end
  self.copy, self.decoding = nil, nil
end

---The terminal may still be reading the files before this one.
---@return string
function View:next_file()
  self.files = self.files + 1
  return vim.fs.joinpath(files.own_dir("run"), ("%d-%d.pixels"):format(self.id, self.files % 4))
end

---Puts pixels where the terminal can read them.
---@param data string
---@return string path
function View:write(data)
  local path = self:next_file()
  local file = assert(io.open(path, "wb"))
  file:write(data)
  file:close()
  return path
end

-- Keys ----------------------------------------------------------------------------------------

---@param factor number
---@param at? ImageView.Point offset from the middle of the window in screen pixels
function View:zoom(factor, at)
  local grid = self.info and self.frame and self:grid()
  if not grid then
    return
  end
  local from = self.frame.scale
  local to = math.min(from * factor, math.max(MAX_SCALE, self:fit_scale(grid)))
  self.center = geometry.zoom_center(self.center, from, to, at or { x = 0, y = 0 })
  self.scale = to
  self:refresh()
end

---@param dx number part of the visible width
---@param dy number
function View:pan(dx, dy)
  if self.frame then
    self.center = { x = self.center.x + dx * self.frame.w, y = self.center.y + dy * self.frame.h }
    self:refresh()
  end
end

function View:fit()
  self.scale, self.center = nil, nil
  self:refresh()
end

function View:actual_size()
  if self.frame then
    self:zoom(1 / self.frame.scale)
  end
end

function View:next_backdrop()
  self.backdrop = self.backdrop % #BACKDROPS + 1
  self:drop_copy()
  self:refresh()
end

function View:toggle_playing()
  if self.player then
    self.paused = not self.paused
    self.player:pause()
    self:refresh()
  end
end

---@param by integer
function View:step(by)
  local names = files.siblings(self.path)
  local current = vim.fn.index(names, vim.fs.basename(self.path))
  if #names < 2 then
    return vim.notify("No other pictures in this folder")
  end
  local name = names[(current + by) % #names + 1]
  local target = vim.fs.joinpath(vim.fs.dirname(self.path), name)
  local old, listed = self.buf, vim.bo[self.buf].buflisted
  local as_picture = files.is_picture(name) and target or M.SCHEME .. target
  vim.cmd.edit({ args = { as_picture }, mods = { keepalt = true }, magic = { file = false, bar = false } })
  vim.bo.buflisted = listed
  if vim.api.nvim_buf_is_valid(old) and #vim.fn.win_findbuf(old) == 0 then
    -- A buffer without a file stays out of the list of recently closed files.
    vim.bo[old].buftype = "nofile"
    vim.api.nvim_buf_delete(old, { force = true })
  end
end

---Offset of the mouse from the middle of the window in screen pixels, nil outside this picture.
---@return ImageView.Point?
function View:mouse()
  local pos = vim.fn.getmousepos()
  local grid = self.painter and self:grid()
  if not grid or pos.winid == 0 or vim.api.nvim_win_get_buf(pos.winid) ~= self.buf or pos.line == 0 then
    return nil
  end
  local info, cell = vim.fn.getwininfo(pos.winid)[1], self.terminal.cell()
  return {
    x = (pos.wincol - 0.5 - grid.cols / 2) * cell.w,
    y = (pos.winrow - info.winbar - 0.5 - grid.rows / 2) * cell.h,
  }
end

---Runs `action` with the mouse on the picture, and the normal mouse action elsewhere.
---@param key string
---@param action fun(at: ImageView.Point)
function View:on_mouse(key, action)
  self:map(key, "Picture mouse", function()
    local at = self:mouse()
    if at then
      return action(at)
    end
    vim.api.nvim_feedkeys(vim.keycode(key), "n", false)
  end)
end

---@param keys string|string[]
---@param desc string
---@param action fun()
function View:map(keys, desc, action)
  for _, key in ipairs(type(keys) == "table" and keys or { keys }) do
    vim.keymap.set("n", key, action, { buf = self.buf, nowait = true, silent = true, desc = desc })
  end
end

function View:set_keys()
  -- stylua: ignore start
  self:map({ "+", "=" }, "Zoom in", function() self:zoom(ZOOM_STEP) end)
  self:map("-", "Zoom out", function() self:zoom(1 / ZOOM_STEP) end)
  self:map("0", "Fit the window", function() self:fit() end)
  self:map("1", "One screen pixel per image pixel", function() self:actual_size() end)
  self:map({ "h", "<Left>" }, "Move left", function() self:pan(-PAN_STEP, 0) end)
  self:map({ "l", "<Right>" }, "Move right", function() self:pan(PAN_STEP, 0) end)
  self:map({ "k", "<Up>" }, "Move up", function() self:pan(0, -PAN_STEP) end)
  self:map({ "j", "<Down>" }, "Move down", function() self:pan(0, PAN_STEP) end)
  self:map("n", "Next picture", function() self:step(1) end)
  self:map("p", "Previous picture", function() self:step(-1) end)
  self:map("b", "Backdrop of transparent parts", function() self:next_backdrop() end)
  self:map("<CR>", "Pause or play a GIF", function() self:toggle_playing() end)
  self:map("o", "Open in the system viewer", function() vim.ui.open(self.path) end)
  self:on_mouse("<ScrollWheelUp>", function(at) self:zoom(ZOOM_STEP, at) end)
  self:on_mouse("<ScrollWheelDown>", function(at) self:zoom(1 / ZOOM_STEP, at) end)
  -- stylua: ignore end
  self:on_mouse("<LeftMouse>", function(at)
    vim.api.nvim_set_current_win(vim.fn.getmousepos().winid)
    self.drag = self.frame and { at = at, center = self.center } or nil
  end)
  self:on_mouse("<LeftDrag>", function(at)
    if self.drag and self.frame then
      local scale = self.frame.scale
      self.center = {
        x = self.drag.center.x - (at.x - self.drag.at.x) / scale,
        y = self.drag.center.y - (at.y - self.drag.at.y) / scale,
      }
      self:refresh()
    end
  end)
  self:on_mouse("<LeftRelease>", function()
    self.drag = nil
  end)
end

-- Files ---------------------------------------------------------------------------------------

---Follows the file, so that a chart drawn again or an SVG just saved shows up by itself.
function View:watch()
  self.poll = vim.uv.new_fs_poll()
  self.poll:start(
    self.path,
    POLL_MS,
    vim.schedule_wrap(function(err)
      if err or self.closed then
        return
      end
      self.stamp = self.stamp + 1
      self:forget()
      self:drop_copy()
      self:refresh()
    end)
  )
end

---What was known of the file no longer holds.
function View:forget()
  self.info = nil
  if self.player then
    self.player:close()
    self.player = nil
  end
end

function View:close()
  if self.closed then
    return
  end
  self.closed = true
  self:forget()
  for _, handle in pairs({ self.poll, self.timer }) do
    handle:stop()
    handle:close()
  end
  self:hide()
  if not self.busy then
    files.remove(self.id)
  end
end

return M
