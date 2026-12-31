-- Puts pictures into the window with the kitty graphics protocol. The terminal keeps each picture
-- and draws it over placeholder cells, so it follows splits, popups and tmux by itself.
local placeholder = require("utils.image_view.placeholder")

local ns = vim.api.nvim_create_namespace("image_view")

---@class ImageView.Source the pixels of a raster, in a file or in memory
---@field path? string
---@field data? string RGBA

---@class ImageView.Painter
---@field exact boolean needs every pixel of the window, as the terminal does not enlarge
---@field plays boolean can show an animation
---@field format string how ImageMagick writes the pixels for show()
---@field rows_kept integer rows at the bottom of the screen that get no picture
---@field show fun(self: ImageView.Painter, view: ImageView.View, job: ImageView.Job, source: ImageView.Source, raster: ImageView.Raster)
---@field hide fun(self: ImageView.Painter, view: ImageView.View)
---@field lost fun(self: ImageView.Painter) the terminal's screen was replaced
---@field recolor fun(self: ImageView.Painter, view: ImageView.View) the highlight groups were cleared

---@class ImageView.KittyPainter: ImageView.Painter
---@field terminal ImageView.Terminal
local Painter = {}
Painter.__index = Painter

---@param terminal ImageView.Terminal
---@return ImageView.KittyPainter
local function new(terminal)
  local remote = terminal.remote()
  return setmetatable({
    terminal = terminal,
    exact = false,
    plays = not remote,
    format = remote and "png" or "rgba",
    rows_kept = 0,
  }, Painter)
end

---Sends and places the picture in one command. A terminal may drop a picture that is not placed
---when the screen is cleared, which Neovim does several times while it starts.
function Painter:transmit(view, job, source, size)
  local keys = { a = "T", U = 1, C = 1, i = view.id, p = 1, c = job.frame.cols, r = job.frame.rows }
  if self.format == "rgba" then
    keys.t, keys.f, keys.s, keys.v = "f", 32, size.w, size.h
    keys.data = vim.base64.encode(source.path or view:write(source.data))
    return self.terminal.request(keys)
  end
  local file = assert(io.open(source.path, "rb"))
  local data = vim.base64.encode(file:read("*a"))
  file:close()
  keys.t, keys.f = "d", 100
  for from = 1, #data, 4096 do
    keys.m = from + 4096 <= #data and 1 or 0
    keys.data = data:sub(from, from + 4095)
    self.terminal.request(keys)
    keys = {}
  end
end

---@param view ImageView.View
local function group_of(view)
  return "ImageView" .. view.id
end

---The terminal reads the picture's id from the color.
function Painter:recolor(view)
  vim.api.nvim_set_hl(0, group_of(view), { fg = view.id, nocombine = true })
end

function Painter:show(view, job, source, raster)
  self:transmit(view, job, source, raster)
  if not view:lay_out(job) then
    return
  end
  vim.api.nvim_buf_clear_namespace(view.buf, ns, 0, -1)
  self:recolor(view)
  local top, left = view.margins(job)
  for row = 1, job.frame.rows do
    vim.api.nvim_buf_set_extmark(view.buf, ns, top + row - 1, 0, {
      virt_text = { { placeholder.row(row, job.frame.cols), group_of(view) } },
      virt_text_win_col = left,
    })
  end
end

function Painter:hide(view)
  if vim.api.nvim_buf_is_valid(view.buf) then
    vim.api.nvim_buf_clear_namespace(view.buf, ns, 0, -1)
  end
  self.terminal.request({ a = "d", d = "I", i = view.id })
end

function Painter:lost() end

return { new = new }
