-- Puts pictures into the window as Sixel. The terminal draws them once and forgets them: whatever
-- Neovim writes there afterwards rubs them out, and what it does not write leaves old parts standing.
-- So this follows the redraws of Neovim, paints again and has the screen cleared.
local ffi = require("ffi")
local sixel = require("utils.image_view.sixel")

local ns = vim.api.nvim_create_namespace("image_view_sixel")

-- Neovim holds its output back between these two, and so does the terminal.
local TOGETHER, SHOW = "\0277\027[?2026h", "\027[?2026l\0278"

-- Returned to Neovim to hear no more of the lines of a window after the first one.
local LAST_ROW = 2 ^ 30

---@class ImageView.Area cells on the screen, counted from 1
---@field row integer
---@field col integer
---@field rows integer
---@field cols integer

---@class ImageView.Picture what the windows of one view should show
---@field job ImageView.Job
---@field source ImageView.Source
---@field raster ImageView.Raster
---@field strips? ImageView.Strip[] the pixels as Sixel, made when they are painted

---@class ImageView.Strip some rows of cells
---@field row integer first one, from 0
---@field text string

---@class ImageView.Paint
---@field picture ImageView.Picture
---@field area ImageView.Area
---@field window ImageView.Area
---@field damaged? boolean Neovim has written over it

---@class ImageView.SixelPainter: ImageView.Painter
---@field terminal ImageView.Terminal
---@field pictures table<ImageView.View, ImageView.Picture>
---@field painted table<integer, ImageView.Paint> by window
---@field busy? boolean the terminal is still drawing
---@field again? boolean something has changed meanwhile
---@field messages? boolean they stay on the screen while a command is typed after them
local Painter = {}
Painter.__index = Painter

---@return ImageView.Area text area of a window
local function area_of(win)
  local info = vim.fn.getwininfo(win)[1]
  return {
    row = info.winrow + info.winbar,
    col = info.wincol + info.textoff,
    rows = info.height,
    cols = info.width - info.textoff,
  }
end

---@param a ImageView.Area
---@param b ImageView.Area
local function overlap(a, b)
  return a.row < b.row + b.rows and b.row < a.row + a.rows and a.col < b.col + b.cols and b.col < a.col + a.cols
end

---@param inner ImageView.Area
---@param outer ImageView.Area
local function inside(inner, outer)
  return inner.row >= outer.row
    and inner.col >= outer.col
    and inner.row + inner.rows <= outer.row + outer.rows
    and inner.col + inner.cols <= outer.col + outer.cols
end

---Whether a command that takes several rows reaches the picture.
---@param area ImageView.Area
local function under_command(area)
  if vim.api.nvim_get_mode().mode:sub(1, 1) ~= "c" then
    return false
  end
  local command = vim.fn.getcmdtype() .. vim.fn.getcmdprompt() .. vim.fn.getcmdline()
  local rows = math.floor(vim.fn.strdisplaywidth(command) / vim.o.columns) + 1
  return rows > vim.o.cmdheight and area.row + area.rows > vim.o.lines - rows + 1
end

---Whether something lies on the picture that would be painted over.
---@param win integer
---@param area ImageView.Area
local function covered(win, area)
  if under_command(area) then
    return true
  end
  local menu = vim.fn.pum_getpos()
  if
    menu.row and overlap(area, { row = menu.row + 1, col = menu.col + 1, rows = menu.height, cols = menu.width + 1 })
  then
    return true
  end
  local own = vim.api.nvim_win_get_config(win).zindex or 0
  for _, other in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    local config = vim.api.nvim_win_get_config(other)
    if other ~= win and config.relative ~= "" and not config.hide and config.zindex >= own then
      local info = vim.fn.getwininfo(other)[1]
      local border = config.border and config.border ~= "none" and 1 or 0
      local place = {
        row = info.winrow,
        col = info.wincol,
        rows = info.height + info.winbar + 2 * border,
        cols = info.width + 2 * border,
      }
      -- A file finder draws the frame of its preview as a popup around it at the same height.
      if overlap(area, place) and not (config.zindex == own and inside(area, place)) then
        return true
      end
    end
  end
  return false
end

---@param terminal ImageView.Terminal
---@return ImageView.SixelPainter
local function new(terminal)
  local self = setmetatable({
    terminal = terminal,
    exact = true,
    plays = true,
    format = "rgba",
    -- A picture that touches the last row makes the terminal scroll.
    rows_kept = 1,
    pictures = {},
    painted = {},
  }, Painter)
  local sync = vim.schedule_wrap(function()
    self:sync()
  end)
  vim.api.nvim_set_decoration_provider(ns, {
    on_win = function(_, win)
      return self.painted[win] ~= nil
    end,
    on_range = function(_, win)
      self.painted[win].damaged = true
      return LAST_ROW
    end,
    on_end = function()
      if next(self.painted) or next(self.pictures) then
        sync()
      end
    end,
  })
  -- Popups, menus, commands and messages go away without a redraw of the windows.
  local group = vim.api.nvim_create_augroup("ImageViewSixel", { clear = true })
  vim.api.nvim_create_autocmd({ "WinClosed", "CompleteDone", "CmdlineChanged" }, { group = group, callback = sync })
  local at_prompt = false
  vim.api.nvim_create_autocmd("CmdlineEnter", {
    group = group,
    callback = function()
      self.messages = at_prompt
    end,
  })
  -- What the command prints may cover the picture, and nothing tells when that is gone.
  vim.api.nvim_create_autocmd("CmdlineLeave", {
    group = group,
    callback = function()
      self.messages = false
      self:damage()
      sync()
    end,
  })
  -- Messages also come without a command. The key that ends their prompt is the first sign of them.
  vim.on_key(function(_, typed)
    if typed ~= "" then
      -- Neovim takes a key that begins a command there a second time, as one that nobody typed.
      at_prompt = vim.api.nvim_get_mode().mode:sub(1, 1) == "r"
    end
    if next(self.painted) and self:has_messages() then
      self:damage()
      sync()
    end
  end, ns)
  return self
end

function Painter:show(view, job, source, raster)
  view:lay_out(job)
  self.pictures[view] = { job = job, source = source, raster = raster }
  self:sync()
end

function Painter:hide(view)
  self.pictures[view] = nil
  vim.schedule(function()
    self:sync()
  end)
end

function Painter:lost()
  self.painted = {}
end

function Painter:recolor() end

---Marks all pictures as written over.
function Painter:damage()
  for _, paint in pairs(self.painted) do
    paint.damaged = true
  end
end

---Whether messages wait for a key, or a question for its answer.
---@return boolean
function Painter:has_messages()
  return self.messages or vim.fn.getcmdtype():find("^[@-]") ~= nil or vim.api.nvim_get_mode().mode:sub(1, 1) == "r"
end

---Windows that can take the picture now, and where in them it belongs.
---@return table<integer, ImageView.Paint>
function Painter:wanted()
  local wanted = {}
  for view, picture in pairs(self.pictures) do
    local job, grid = picture.job, view:grid()
    -- After a change of its size a window waits for the picture that fits.
    if grid and grid.cols == job.grid.cols and grid.rows == job.grid.rows then
      local top, left = view.margins(job)
      for _, win in ipairs(view:windows()) do
        local window = area_of(win)
        wanted[win] = {
          picture = picture,
          window = window,
          area = { row = window.row + top, col = window.col + left, rows = job.frame.rows, cols = job.frame.cols },
        }
      end
    end
  end
  return wanted
end

---Writes rows of cells as one text, or as several when a text may not get that long.
---@param strips ImageView.Strip[]
---@param pixels ffi.cdata* RGBA of the whole picture
---@param size ImageView.Pixels of one row of cells
---@param limit number
local function add_strips(strips, pixels, size, row, rows, limit)
  local text = sixel.encode(pixels + row * size.w * size.h, size.w, rows * size.h)
  if #text <= limit or rows == 1 then
    strips[#strips + 1] = { row = row, text = text }
    return
  end
  local half = math.floor(rows / 2)
  add_strips(strips, pixels, size, row, half, limit)
  add_strips(strips, pixels, size, row + half, rows - half, limit)
end

---@param picture ImageView.Picture
---@param limit number
---@return ImageView.Strip[]
local function encoded(picture, limit)
  if not picture.strips then
    local pixels, size, rows = picture.source.data, picture.raster, picture.job.frame.rows
    if not pixels then
      local file = assert(io.open(picture.source.path, "rb"))
      pixels = file:read("*a")
      file:close()
    end
    -- A file that the next picture has replaced already is shorter while it is written.
    picture.strips = {}
    if #pixels == size.w * size.h * 4 then
      local row = { w = size.w, h = size.h / rows }
      add_strips(picture.strips, ffi.cast("const int32_t*", pixels), row, 0, rows, limit)
    end
    picture.source = {}
  end
  return picture.strips
end

---Blank cells in the color of the window.
---@param area ImageView.Area
local function erase(area)
  local background = vim.api.nvim_get_hl(0, { name = "Normal", link = false }).bg
  local text = { "\027[0m" }
  if background then
    local red, green = math.floor(background / 65536), math.floor(background / 256) % 256
    text[1] = ("\027[0;48;2;%d;%d;%dm"):format(red, green, background % 256)
  end
  for row = area.row, area.row + area.rows - 1 do
    text[#text + 1] = ("\027[%d;%dH\027[%dX"):format(row, area.col, area.cols)
  end
  return table.concat(text)
end

---Whether a picture hides all of the one before. The cells at its edge may be filled in part only.
---@param old ImageView.Paint
---@param new ImageView.Paint
local function same_place(old, new)
  return vim.deep_equal(old.area, new.area) and vim.deep_equal(old.picture.raster, new.picture.raster)
end

---Brings the screen in line with the pictures.
function Painter:sync()
  if self.busy then
    self.again = true
    return
  elseif self:has_messages() then
    return
  end
  local wanted = self:wanted()
  for win, paint in pairs(self.painted) do
    local new = wanted[win]
    if
      not new
      or not vim.deep_equal(new.window, paint.window)
      or (not same_place(paint, new) and covered(win, paint.area) and not covered(win, new.area))
    then
      -- Cells of the picture belong to something else now, and Neovim does not write those that stay
      -- blank. Unlike :redraw!, :mode clears the terminal.
      self.painted = {}
      vim.cmd.mode()
      break
    end
  end
  local text = {}
  for win, paint in pairs(wanted) do
    local old = self.painted[win]
    if covered(win, paint.area) then
      -- What it leaves rubbed out is painted when it is gone.
      if old then
        old.damaged = true
      end
    elseif not old or old.damaged or old.picture ~= paint.picture then
      if old and not same_place(old, paint) then
        text[#text + 1] = erase(old.area)
      end
      for _, strip in ipairs(encoded(paint.picture, self.terminal.longest())) do
        text[#text + 1] = ("\027[%d;%dH"):format(paint.area.row + strip.row, paint.area.col) .. strip.text
      end
      self.painted[win] = paint
    end
  end
  if #text == 0 then
    return
  end
  self.busy = true
  self.terminal.send(TOGETHER .. table.concat(text) .. SHOW)
  self.terminal.settled(function()
    self.busy = false
    if self.again then
      self.again = false
      self:sync()
    end
  end)
end

return { new = new }
