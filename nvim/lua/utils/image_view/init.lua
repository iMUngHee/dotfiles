-- Picture viewer: opens an image file as the picture, with zoom, panning and the other pictures
-- of its folder. An SVG opens as text; `image://<path>` or toggle_beside() shows its picture.
-- The window gets placeholder cells, and only the visible part of the picture is sent, so a large
-- photo stays quick and the picture survives splits, popups and tmux.
local geometry = require("utils.image_view.geometry")
local magick = require("utils.image_view.magick")
local pixels = require("utils.image_view.pixels")
local placeholder = require("utils.image_view.placeholder")

local M = {}

local SCHEME = "image://"
local RASTER = { "png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "heic", "heif", "avif", "ico" }
local ZOOM_STEP = 1.25
local MAX_SCALE = 32
local PAN_STEP = 1 / 8
-- An SVG is decoded larger than it is shown, so that the first zoom steps stay sharp.
local VECTOR_DETAIL = 4
local VECTOR_MAX_SIDE = 8192
local POLL_MS = 500
local SMOOTH_AFTER_MS = 120
local BACKDROPS = { "checker", "white", "black" }
local KEYS = "+ - zoom  0 fit  1 100%  hjkl move  n p next/prev  b backdrop  o open"

---@class ImageView.Terminal
---@field detect fun(done: fun()) calls back once the terminal is known
---@field shows_pictures fun(): boolean
---@field remote fun(): boolean the terminal cannot read files of this machine
---@field cell fun(): {w: number, h: number, scale: number} size of a cell in screen pixels
---@field request fun(keys: table) sends one graphics command

---@type ImageView.Terminal
local terminal

---@class ImageView.View
---@field buf integer
---@field path string
---@field link? string path that ImageMagick opens
---@field source? string the same with the reader for it, such as "png:<link>"
---@field position? string place among the pictures of the folder
---@field id integer picture id in the terminal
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
---@field look? string names what the window should show
---@field shown? string names what it shows
---@field layout? string names the placeholder cells in the buffer
---@field busy? boolean ImageMagick is drawing
---@field wanted? ImageView.Job drawn after that
---@field timer? uv.uv_timer_t
---@field files integer counts the files written for the terminal
---@field drag? {at: ImageView.Point, center: ImageView.Point}
---@field poll? uv.uv_fs_poll_t
---@field ready? boolean the terminal is known and shows pictures
---@field bare? boolean the window belongs to a file finder: no title line and no keys
---@field closed? boolean
local View = {}
View.__index = View

---@class ImageView.Job
---@field look string
---@field frame ImageView.Frame
---@field grid ImageView.Grid

---@type table<integer, ImageView.View>
local views = {}
local ns = vim.api.nvim_create_namespace("image_view")
local group = vim.api.nvim_create_augroup("ImageView", { clear = true })

-- Files ---------------------------------------------------------------------------------------

local function base_dir()
  return vim.fs.joinpath(vim.fn.stdpath("cache"), "image-view")
end

local function own_dir()
  return vim.fs.joinpath(base_dir(), tostring(vim.fn.getpid()))
end

---A session that crashed leaves its decoded pictures behind.
local function remove_leftovers()
  for name in vim.fs.dir(base_dir()) do
    local pid = tonumber(name)
    if pid and not vim.uv.kill(pid, 0) then
      vim.fs.rm(vim.fs.joinpath(base_dir(), name), { recursive = true, force = true })
    end
  end
end

---Absolute path with forward slashes. Dollar signs and tildes are part of a name.
---@param path string
local function absolute(path)
  return vim.fs.normalize(vim.fn.fnamemodify(path, ":p"), { plain = true })
end

---@param path string
---@return string extension in lower case
local function extension(path)
  return (path:match("%.([^./\\]+)$") or ""):lower()
end

---Pictures in the folder of `path` in the order a file manager shows them.
---@param path string
---@return string[] names
function M.siblings(path)
  local names = {}
  for name, kind in vim.fs.dir(vim.fs.dirname(path)) do
    local ext = extension(name)
    if kind ~= "directory" and (ext == "svg" or vim.list_contains(RASTER, ext)) then
      names[#names + 1] = name
    end
  end
  local function sort_key(name)
    return (name:lower():gsub("%d+", function(digits)
      return ("%012d"):format(tonumber(digits))
    end))
  end
  table.sort(names, function(a, b)
    local ka, kb = sort_key(a), sort_key(b)
    return ka == kb and a < b or ka < kb
  end)
  return names
end

-- Terminal ------------------------------------------------------------------------------------

local last_id = 0

---Unique among the pictures of this Neovim, and most likely among those of others in the same
---terminal: the upper 10 bits come from the process, snacks.nvim counts up from 0 below them.
local function new_id()
  last_id = last_id + 1
  local pid = vim.fn.getpid()
  local instance = bit.band(bit.bxor(pid, bit.rshift(pid, 5), bit.rshift(pid, 10)), 0x3FF)
  return bit.bor(bit.lshift(instance, 14), 0x2000 + last_id % 0x2000)
end

---Sends and places the picture in one command. A terminal may drop a picture that is not placed
---when the screen is cleared, which Neovim does several times while it starts.
---@param view ImageView.View
---@param job ImageView.Job
---@param path string
---@param size ImageView.Pixels
local function transmit(view, job, path, size)
  local keys = { a = "T", U = 1, C = 1, i = view.id, p = 1, c = job.frame.cols, r = job.frame.rows }
  if not terminal.remote() then
    keys.t, keys.f, keys.s, keys.v = "f", 32, size.w, size.h
    keys.data = vim.base64.encode(path)
    return terminal.request(keys)
  end
  local file = assert(io.open(path, "rb"))
  local data = vim.base64.encode(file:read("*a"))
  file:close()
  keys.t, keys.f = "d", 100
  for from = 1, #data, 4096 do
    keys.m = from + 4096 <= #data and 1 or 0
    keys.data = data:sub(from, from + 4095)
    terminal.request(keys)
    keys = {}
  end
end

-- Window --------------------------------------------------------------------------------------

---Cells that every window showing the buffer has. The buffer has one layout for all of them.
---@return ImageView.Grid?
function View:grid()
  local grid
  for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    if vim.api.nvim_win_get_buf(win) == self.buf then
      local info = vim.fn.getwininfo(win)[1]
      grid = grid or { cols = placeholder.MAX, rows = placeholder.MAX }
      grid.cols = math.min(grid.cols, info.width - info.textoff)
      grid.rows = math.min(grid.rows, info.height)
    end
  end
  return grid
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
  local names = M.siblings(self.path)
  local index = vim.fn.index(names, vim.fs.basename(self.path))
  self.position = index >= 0 and ("%d/%d"):format(index + 1, #names) or nil
end

---@return string
function View:title()
  local parts = {}
  if self.info then
    parts[#parts + 1] = ("%s %d×%d"):format(self.info.format, self.info.w, self.info.h)
  end
  if self.frame then
    parts[#parts + 1] = ("%d%%%%"):format(math.floor(self.frame.scale * 100 + 0.5))
  end
  parts[#parts + 1] = self.position
  return " " .. table.concat(parts, "  ") .. "  %=%#Comment#" .. KEYS:gsub("%%", "%%%%") .. " %<"
end

local function set_lines(buf, lines)
  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modifiable = false
  vim.bo[buf].modified = false
end

---Placeholder cells for a picture of this size, centered in the window.
---@param job ImageView.Job
function View:place(job)
  local frame, grid = job.frame, job.grid
  local layout = table.concat({ frame.cols, frame.rows, grid.cols, grid.rows }, " ")
  if layout == self.layout then
    return
  end
  self.layout = layout
  local lines = {}
  for row = 1, grid.rows do
    lines[row] = ""
  end
  set_lines(self.buf, lines)
  vim.api.nvim_buf_clear_namespace(self.buf, ns, 0, -1)
  local top = math.floor((grid.rows - frame.rows) / 2)
  local left = math.floor((grid.cols - frame.cols) / 2)
  for row = 1, frame.rows do
    vim.api.nvim_buf_set_extmark(self.buf, ns, top + row - 1, 0, {
      virt_text = { { placeholder.row(row, frame.cols), "ImageView" .. self.id } },
      virt_text_win_col = left,
    })
  end
  for _, win in ipairs(vim.fn.win_findbuf(self.buf)) do
    vim.api.nvim_win_call(win, function()
      vim.fn.winrestview({ topline = 1, lnum = 1, col = 0, leftcol = 0 })
    end)
  end
end

---@param text string
function View:message(text)
  self.layout, self.shown = nil, nil
  vim.api.nvim_buf_clear_namespace(self.buf, ns, 0, -1)
  local lines = { "" }
  for line in vim.gsplit(vim.fs.basename(self.path) .. "\n" .. text, "\n") do
    lines[#lines + 1] = "  " .. line
  end
  if not self.bare then
    lines[#lines + 1] = "  Press o to open it in the system viewer."
  end
  set_lines(self.buf, lines)
end

function View:set_highlight()
  vim.api.nvim_set_hl(0, "ImageView" .. self.id, { fg = self.id, nocombine = true })
end

-- Drawing -------------------------------------------------------------------------------------

---Scale at which the whole picture is visible. A small bitmap keeps its size, an SVG has none.
---@param grid ImageView.Grid
---@return number
function View:fit_scale(grid)
  local cell = terminal.cell()
  return geometry.fit(self.info, grid, cell, not self.info.vector and math.max(1, cell.scale) or nil)
end

---Works out what the window should show and draws it unless it is there already.
function View:refresh()
  local grid = self.ready and not self.closed and self:grid() or nil
  if not grid then
    return self.bare and self:forget_hidden()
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
  local frame = geometry.frame(self.info, grid, terminal.cell(), self.scale or fit, center)
  self.frame, self.center = frame, frame.center
  self:style_windows()
  -- stylua: ignore
  local look = table.concat({
    self.stamp, self.backdrop, grid.cols, grid.rows, frame.cols, frame.rows, frame.x, frame.y, frame.w, frame.h,
  }, " ")
  self.look = look
  if look ~= self.shown then
    self:draw({ look = look, frame = frame, grid = grid })
  end
end

---A file finder keeps every preview it made. The terminal's picture memory is limited, and it
---would drop some of them without notice.
function View:forget_hidden()
  if self.shown and #vim.fn.win_findbuf(self.buf) == 0 then
    self.shown = nil
    terminal.request({ a = "d", d = "I", i = self.id })
  end
end

---Gives ImageMagick a link with a plain name: it takes brackets, braces and percent signs for
---patterns, and would show "photo 1.png" for "photo [1].png".
---@return string path
function View:make_link()
  local link = vim.fs.joinpath(own_dir(), self.id .. "-link")
  -- One may be left of a crashed session that had the same process id.
  vim.fs.rm(link, { force = true })
  -- Windows allows links to administrators and developers only.
  return vim.uv.fs_symlink(self.path, link) and link or self.path
end

---Reads the size of the picture. A file that is being rewritten keeps its last good picture.
function View:load()
  if self.loading == self.stamp then
    return
  end
  local stamp = self.stamp
  self.loading = stamp
  if not vim.uv.fs_stat(self.path) then
    return self:failed("There is no such file.")
  end
  local reader = magick.reader(self.path)
  if not reader then
    return self:failed("This file is no picture, or of a kind that is not shown here.")
  end
  self.source = reader .. ":" .. self.link
  if not self.bare then
    self:find_position()
  end
  magick.identify(self.source, function(err, info)
    if self.closed or stamp ~= self.stamp then
      return
    elseif err then
      return self:failed(err)
    end
    if self.known and (self.known.w ~= info.w or self.known.h ~= info.h) then
      self.scale, self.center = nil, nil
    end
    self.info, self.known = info, info
    self:refresh()
  end)
end

---@param err string
function View:failed(err)
  if not self.shown then
    self:message(err)
  end
end

---@param job ImageView.Job
function View:draw(job)
  if self.scale and not self.copy then
    return self:decode(job.grid)
  elseif not self.scale or terminal.remote() then
    return self:smooth(job)
  end
  local crop = geometry.crop(job.frame, self.copy)
  local raster = geometry.raster(job.frame, terminal.cell(), self.copy.detail)
  local out = self:next_file()
  if pixels.cut(self.copy, crop, raster, out) then
    self:show(job, out, raster)
  end
  if crop.w == raster.inner.w and crop.h == raster.inner.h then
    return
  end
  self.timer = self.timer or assert(vim.uv.new_timer())
  self.timer:start(
    SMOOTH_AFTER_MS,
    0,
    vim.schedule_wrap(function()
      if self.look == job.look and not self.closed then
        self:smooth(job)
      end
    end)
  )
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
  local raster = geometry.raster(job.frame, terminal.cell(), self.scale and self.copy.detail or math.huge)
  local function done(err)
    local wanted = self.wanted
    self.busy, self.wanted = false, nil
    if self.closed then
      return self:remove_files()
    elseif job.look == self.look then
      if err then
        return self:failed(err)
      end
      return self:show(job, out, raster)
    elseif wanted and wanted.look == self.look then
      self:smooth(wanted)
    end
  end
  local target = (terminal.remote() and "png:" or "rgba:") .. out
  if self.scale then
    magick.part(self.copy, geometry.crop(job.frame, self.copy), raster, target, done)
  else
    magick.whole(self.info, self.source, job.frame.scale, BACKDROPS[self.backdrop], raster, target, done)
  end
end

---@param job ImageView.Job
---@param path string
---@param raster ImageView.Raster
function View:show(job, path, raster)
  transmit(self, job, path, raster)
  self:place(job)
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
  local out = vim.fs.joinpath(own_dir(), ("%d-%s.copy"):format(self.id, version))
  magick.decode(info, self.source, out, scale, BACKDROPS[self.backdrop], function(err, copy)
    if self.closed then
      return self:remove_files()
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
  return vim.fs.joinpath(own_dir(), ("%d-%d.pixels"):format(self.id, self.files % 4))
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

---@param by integer
function View:step(by)
  local names = M.siblings(self.path)
  local current = vim.fn.index(names, vim.fs.basename(self.path))
  if #names < 2 then
    return vim.notify("No other pictures in this folder")
  end
  local name = names[(current + by) % #names + 1]
  local target = vim.fs.joinpath(vim.fs.dirname(self.path), name)
  local old, listed = self.buf, vim.bo[self.buf].buflisted
  local as_picture = extension(name) == "svg" and SCHEME .. target or target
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
  local grid = self:grid()
  if not grid or pos.winid == 0 or vim.api.nvim_win_get_buf(pos.winid) ~= self.buf or pos.line == 0 then
    return nil
  end
  local info, cell = vim.fn.getwininfo(pos.winid)[1], terminal.cell()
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

-- Life of a view ------------------------------------------------------------------------------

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
      self.info = nil
      self:drop_copy()
      self:refresh()
    end)
  )
end

function View:remove_files()
  for name in vim.fs.dir(own_dir()) do
    if vim.startswith(name, self.id .. "-") then
      vim.fs.rm(vim.fs.joinpath(own_dir(), name), { force = true })
    end
  end
end

function View:close()
  if self.closed then
    return
  end
  self.closed = true
  views[self.buf] = nil
  for _, handle in pairs({ self.poll, self.timer }) do
    handle:stop()
    handle:close()
  end
  terminal.request({ a = "d", d = "I", i = self.id })
  if not self.busy then
    self:remove_files()
  end
end

---The block cursor would sit on the picture.
local function sync_cursor()
  local hidden = "n-v:block-ImageViewCursor"
  local current = vim.o.guicursor
  local without = current:gsub(",?" .. vim.pesc(hidden), "")
  local wanted = without
  if views[vim.api.nvim_get_current_buf()] then
    wanted = without == "" and hidden or without .. "," .. hidden
  end
  if wanted ~= current then
    vim.o.guicursor = wanted
  end
end

---Turns a buffer into the picture of `path`.
---@param buf integer
---@param path string
---@param bare? boolean
local function attach(buf, path, bare)
  if views[buf] then
    views[buf]:close()
  end
  vim.bo[buf].undolevels = -1
  vim.bo[buf].swapfile = false
  vim.bo[buf].modifiable = false
  vim.bo[buf].filetype = "image"
  local view = setmetatable({ buf = buf, path = path, bare = bare, id = new_id() }, View)
  view.backdrop, view.stamp, view.files = 1, 1, 0
  views[buf] = view
  vim.diagnostic.enable(false, { bufnr = buf })
  view:set_highlight()
  if not bare then
    view:set_keys()
    -- The buffer holds blank lines, which must not replace the picture.
    vim.api.nvim_clear_autocmds({ group = group, event = "BufWriteCmd", buf = buf })
    vim.api.nvim_create_autocmd("BufWriteCmd", {
      group = group,
      buf = buf,
      callback = function()
        vim.notify("A picture cannot be saved from here", vim.log.levels.WARN)
      end,
    })
  end
  sync_cursor()
  terminal.detect(function()
    if view.closed or not vim.api.nvim_buf_is_valid(buf) then
      return
    elseif not terminal.shows_pictures() then
      return view:message("This terminal cannot show pictures. Ghostty and kitty can.")
    end
    vim.fn.mkdir(own_dir(), "p")
    view.link = view:make_link()
    view.ready = true
    view:watch()
    view:refresh()
  end)
end

---Whether a file opens as a picture. An SVG opens as text.
---@param path string
---@return boolean
function M.is_picture(path)
  return vim.list_contains(RASTER, extension(path))
end

---Shows a picture in the preview buffer of a file finder.
---@param buf integer
---@param path string
function M.preview(buf, path)
  path = absolute(path)
  if views[buf] and views[buf].path == path then
    return views[buf]:refresh()
  end
  attach(buf, path, true)
end

---Shows or hides the picture of an SVG file to the right of its text.
---@param buf integer
function M.toggle_beside(buf)
  local path = absolute(vim.api.nvim_buf_get_name(buf))
  if not vim.uv.fs_stat(path) then
    return vim.notify("Save the file first, the picture is made from it", vim.log.levels.WARN)
  end
  local picture = vim.fn.bufadd(SCHEME .. path)
  for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    if vim.api.nvim_win_get_buf(win) == picture then
      return vim.api.nvim_win_close(win, false)
    end
  end
  vim.bo[picture].buflisted = false
  vim.api.nvim_open_win(picture, false, { split = "right", win = 0 })
end

---Name patterns that match the extensions in any case, such as *.[jJ][pP][gG].
---@return string[]
local function file_patterns()
  return vim.tbl_map(function(ext)
    return "*." .. ext:gsub("%a", function(letter)
      return ("[%s%s]"):format(letter, letter:upper())
    end)
  end, RASTER)
end

---@param opts {terminal: ImageView.Terminal}
function M.setup(opts)
  terminal = opts.terminal
  local function on(events, pattern, callback)
    vim.api.nvim_create_autocmd(events, { group = group, pattern = pattern, callback = callback })
  end
  local function each(action)
    return function()
      for _, view in pairs(views) do
        action(view)
      end
    end
  end

  on("BufReadCmd", file_patterns(), function(args)
    -- Names such as ssh:// belong to the plugin that made them.
    if not args.file:find("^%a[%w+.-]+://") then
      attach(args.buf, absolute(args.file))
    end
  end)
  on("BufReadCmd", SCHEME .. "*", function(args)
    vim.bo[args.buf].buftype = "nofile"
    vim.bo[args.buf].bufhidden = "wipe"
    attach(args.buf, absolute(args.file:sub(#SCHEME + 1)))
  end)
  on({ "BufUnload", "BufWipeout" }, "*", function(args)
    if views[args.buf] then
      views[args.buf]:close()
    end
  end)
  on({ "BufEnter", "BufLeave", "WinEnter", "WinLeave" }, "*", vim.schedule_wrap(sync_cursor))
  on({ "BufWinEnter", "WinResized", "VimResized", "TabEnter" }, "*", vim.schedule_wrap(each(View.refresh)))
  -- Telescope puts a preview into its window without the events above.
  on("User", "TelescopePreviewerLoaded", vim.schedule_wrap(each(View.refresh)))
  on("ColorScheme", "*", each(View.set_highlight))
  on("ColorScheme", "*", function()
    vim.api.nvim_set_hl(0, "ImageViewCursor", { blend = 100, nocombine = true })
  end)
  -- The terminal shows another screen while Neovim is suspended.
  on(
    "VimResume",
    "*",
    each(function(view)
      view.shown = nil
      view:refresh()
    end)
  )
  on("VimLeavePre", "*", function()
    each(View.close)()
    vim.fs.rm(own_dir(), { recursive = true, force = true })
  end)
  vim.api.nvim_set_hl(0, "ImageViewCursor", { blend = 100, nocombine = true })
  vim.schedule(remove_leftovers)
end

return M
