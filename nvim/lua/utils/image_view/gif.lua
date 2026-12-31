-- Plays a GIF without ImageMagick, which would decode every frame at once: a short clip of a screen
-- takes gigabytes that way. Here one frame is decoded when its turn comes.
-- https://www.w3.org/Graphics/GIF/spec-gif89a.txt
local ffi = require("ffi")
local bit = require("bit")

local M = {}

local EXTENSION, IMAGE, TRAILER = 0x21, 0x2C, 0x3B
local GRAPHIC_CONTROL = 0xF9
local RESTORE_BACKGROUND, RESTORE_PREVIOUS = 2, 3
local MAX_CODE = 4096
-- Sizes in a file may be made up. A canvas of this many pixels takes 256 MB.
local MAX_PIXELS = 2 ^ 26
-- Pictures on the web that ask for less get this much, as browsers have made it a rule.
local SHORTEST_MS, DEFAULT_MS = 20, 100

---@class ImageView.Gif
---@field w integer
---@field h integer
---@field canvas ffi.cdata* uint32_t[w * h], RGBA as the bytes lie in memory, 0 where nothing was drawn
---@field frames integer
---@field frame integer shown at the moment, from 1
---@field private data string
---@field private first integer position of the first block
---@field private at integer position of the next block
---@field private colors? ffi.cdata*
---@field private saved? ffi.cdata* canvas before a frame that will be taken back
---@field private indices? ffi.cdata* uint8_t[room], colors of the frame that is being decoded
---@field private room? integer
---@field private undo? {how: integer, x: integer, y: integer, w: integer, h: integer}
local Gif = {}
Gif.__index = Gif

-- Working space of the decoder, shared by all pictures: only one frame is decoded at a time.
local prefix = ffi.new("uint16_t[?]", MAX_CODE)
local suffix = ffi.new("uint8_t[?]", MAX_CODE)
local length = ffi.new("uint16_t[?]", MAX_CODE)

local function u16(data, at)
  local low, high = data:byte(at, at + 1)
  return low + high * 256
end

---@param data string
---@param at integer
---@param count integer
local function color_table(data, at, count)
  local colors = ffi.new("uint32_t[256]")
  for index = 0, count - 1 do
    local r, g, b = data:byte(at + index * 3, at + index * 3 + 2)
    colors[index] = bit.bor(r, bit.lshift(g, 8), bit.lshift(b, 16), 0xFF000000)
  end
  return colors
end

---Position after a chain of data blocks.
local function skip_blocks(data, at)
  while true do
    local size = data:byte(at)
    if not size or size == 0 then
      return at + 1
    end
    at = at + 1 + size
  end
end

---@param flags integer
---@return integer entries of the color table that the flags announce
local function table_size(flags)
  return flags >= 0x80 and bit.lshift(2, bit.band(flags, 7)) or 0
end

---Undoes the compression of one frame.
---@param data string
---@param at integer position of the code size
---@param out ffi.cdata* uint8_t[count]
---@param count integer
---@return integer pixels decoded, fewer than `count` in a damaged file
local function decompress(data, at, out, count)
  local min_size = data:byte(at) or 0
  if min_size < 1 or min_size > 11 then
    return 0
  end
  local bytes = ffi.cast("const uint8_t*", data)
  local last = #data
  local clear = bit.lshift(1, min_size)
  for code = 0, clear - 1 do
    suffix[code], length[code] = bit.band(code, 0xFF), 1
  end
  local size, next_code, old = min_size + 1, clear + 2, -1
  local buffer, bits, left, written = 0, 0, 0, 0
  local mask = bit.lshift(1, size) - 1
  -- `at` is 1-based, so it is the offset of the byte that follows.
  while written < count do
    while bits < size do
      if left == 0 then
        if at >= last then
          return written
        end
        left = bytes[at]
        at = at + 1
        if left == 0 then
          return written
        end
      end
      if at >= last then
        return written
      end
      buffer = bit.bor(buffer, bit.lshift(bytes[at], bits))
      at, left, bits = at + 1, left - 1, bits + 8
    end
    local code = bit.band(buffer, mask)
    buffer, bits = bit.rshift(buffer, size), bits - size
    if code == clear then
      size, next_code, old = min_size + 1, clear + 2, -1
      mask = bit.lshift(1, size) - 1
    elseif code == clear + 1 then
      return written
    elseif old < 0 then
      if code >= clear then
        return written
      end
      out[written], written, old = code, written + 1, code
    else
      if code > next_code then
        return written
      end
      -- A code that is not defined yet stands for the previous text and its own first byte.
      local text = code < next_code and code or old
      local size_of_text = length[text]
      local stop = written + size_of_text
      local position, walk = stop - 1, text
      while walk >= clear do
        if position < count then
          out[position] = suffix[walk]
        end
        walk, position = prefix[walk], position - 1
      end
      if position < count then
        out[position] = walk
      end
      if code == next_code then
        if stop < count then
          out[stop] = walk
        end
        stop = stop + 1
      end
      if next_code < MAX_CODE then
        prefix[next_code], suffix[next_code], length[next_code] = old, walk, length[old] + 1
        next_code = next_code + 1
        if next_code > mask and size < 12 then
          size = size + 1
          mask = bit.lshift(1, size) - 1
        end
      end
      written, old = math.min(stop, count), code
    end
  end
  return written
end

---@param data string content of the file
---@return ImageView.Gif?
function M.open(data)
  if not data:find("^GIF8[79]a") or #data < 14 then
    return nil
  end
  local w, h, flags = u16(data, 7), u16(data, 9), data:byte(11)
  local count = table_size(flags)
  if w == 0 or h == 0 or w * h > MAX_PIXELS or #data < 14 + count * 3 then
    return nil
  end
  local self = setmetatable({ data = data, w = w, h = h, frame = 0, frames = 0 }, Gif)
  self.colors = count > 0 and color_table(data, 14, count) or nil
  self.first = 14 + count * 3
  local at = self.first
  while true do
    local kind = data:byte(at)
    if kind == EXTENSION then
      at = skip_blocks(data, at + 2)
    elseif kind == IMAGE and at + 10 <= #data then
      self.frames = self.frames + 1
      at = skip_blocks(data, at + 11 + table_size(data:byte(at + 9)) * 3)
    else
      break
    end
  end
  if self.frames == 0 then
    return nil
  end
  self:rewind()
  return self
end

function Gif:rewind()
  self.at, self.frame, self.undo = self.first, 0, nil
  self.canvas = self.canvas or ffi.new("uint32_t[?]", self.w * self.h)
  ffi.fill(self.canvas, self.w * self.h * 4)
end

---Takes the frame before away in the way that it asked for.
function Gif:dispose()
  local undo = self.undo
  self.undo = nil
  if not undo then
    return
  elseif undo.how == RESTORE_PREVIOUS then
    ffi.copy(self.canvas, self.saved, self.w * self.h * 4)
  elseif undo.how == RESTORE_BACKGROUND then
    for y = undo.y, undo.y + undo.h - 1 do
      ffi.fill(self.canvas + y * self.w + undo.x, undo.w * 4)
    end
  end
end

---Rows of an interlaced frame come in four passes.
local function row_order(h)
  local rows = ffi.new("uint16_t[?]", h)
  local index = 0
  for _, pass in ipairs({ { 0, 8 }, { 4, 8 }, { 2, 4 }, { 1, 2 } }) do
    for y = pass[1], h - 1, pass[2] do
      rows[index] = y
      index = index + 1
    end
  end
  return rows
end

---Draws the next frame on the canvas, after the last one the first again.
---@return number ms for which it is shown
function Gif:next()
  if self.frame >= self.frames then
    self:rewind()
  end
  self:dispose()
  local data = self.data
  local delay, transparent, how = 0, -1, 0
  while data:byte(self.at) == EXTENSION do
    if data:byte(self.at + 1) == GRAPHIC_CONTROL and data:byte(self.at + 2) == 4 and self.at + 6 <= #data then
      local flags = data:byte(self.at + 3)
      how = bit.band(bit.rshift(flags, 2), 7)
      delay = u16(data, self.at + 4) * 10
      transparent = bit.band(flags, 1) == 1 and data:byte(self.at + 6) or -1
    end
    self.at = skip_blocks(data, self.at + 2)
  end
  self:draw(transparent, how)
  self.frame = self.frame + 1
  return delay < SHORTEST_MS and DEFAULT_MS or delay
end

---@param transparent integer color that leaves the canvas as it is, or -1
---@param how integer what happens to the frame before the next one
function Gif:draw(transparent, how)
  local data, at = self.data, self.at
  local x, y, w, h, flags =
    u16(data, at + 1), u16(data, at + 3), u16(data, at + 5), u16(data, at + 7), data:byte(at + 9)
  local count = table_size(flags)
  local colors = count > 0 and #data >= at + 10 + count * 3 and color_table(data, at + 10, count) or self.colors
  at = at + 10 + count * 3
  self.at = skip_blocks(data, at + 1)
  -- What a frame has outside of the picture is not seen.
  local shown_w, shown_h = math.min(w, self.w - x), math.min(h, self.h - y)
  local rows = bit.band(flags, 0x40) ~= 0 and row_order(h) or nil
  local lines = rows and h or shown_h
  local needed = w * lines
  if not colors or shown_w <= 0 or shown_h <= 0 or needed > MAX_PIXELS then
    return
  end
  if how == RESTORE_PREVIOUS then
    self.saved = self.saved or ffi.new("uint32_t[?]", self.w * self.h)
    ffi.copy(self.saved, self.canvas, self.w * self.h * 4)
  end
  self.undo = { how = how, x = x, y = y, w = shown_w, h = shown_h }
  if needed > (self.room or 0) then
    self.indices, self.room = ffi.new("uint8_t[?]", needed), needed
  end
  local indices = self.indices
  local decoded = decompress(data, at, indices, needed)
  for line = 0, math.min(lines, math.ceil(decoded / w)) - 1 do
    local row = rows and rows[line] or line
    if row < shown_h then
      local from, to = indices + line * w, self.canvas + (y + row) * self.w + x
      for col = 0, math.min(shown_w, decoded - line * w) - 1 do
        local index = from[col]
        if index ~= transparent then
          to[col] = colors[index]
        end
      end
    end
  end
end

return M
