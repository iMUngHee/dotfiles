-- Cuts a part out of a decoded picture without leaving Neovim.
local bit = require("bit")
local ffi = require("ffi")

local M = {}

local PIXEL = 4 -- bytes of 8-bit RGBA
-- From this many source pixels per written one on, dropping the others harms small text.
local SHRUNK = 1.2
-- The same backdrops as those of ImageMagick, see magick.lua.
local CHECKER, LIGHT, DARK = 15, 0xFF999999, 0xFF666666
local PLAIN = { white = 0xFFFFFFFF, black = 0xFF000000 }

---Takes the nearest pixel, which is fast enough to follow a held key. ImageMagick delivers the smooth
---version afterwards.
---@param copy ImageView.Copy
---@param crop ImageView.Crop
---@param raster ImageView.Raster
---@param out string
---@return boolean written
function M.cut(copy, crop, raster, out)
  local source, target = io.open(copy.path, "rb"), io.open(out, "wb")
  if not source or not target then
    return false
  end
  local w, h = raster.inner.w, raster.inner.h
  local columns = ffi.new("int32_t[?]", w)
  for col = 0, w - 1 do
    columns[col] = math.floor((col + 0.5) * crop.w / w)
  end
  -- Zero is transparent, for the edge around a picture that does not fill its cells.
  local line = ffi.new("uint32_t[?]", raster.w)
  local empty = ffi.string(line, raster.w * PIXEL)
  local left, top = math.floor((raster.w - w) / 2), math.floor((raster.h - h) / 2)
  local last, text
  target:write(empty:rep(top))
  for row = 0, h - 1 do
    local y = crop.y + math.floor((row + 0.5) * crop.h / h)
    if y ~= last then
      source:seek("set", (y * copy.w + crop.x) * PIXEL)
      local data = source:read(crop.w * PIXEL)
      if not data or #data < crop.w * PIXEL then
        source:close()
        target:close()
        return false
      end
      local pixels = ffi.cast("const uint32_t*", data)
      for col = 0, w - 1 do
        line[left + col] = pixels[columns[col]]
      end
      last, text = y, ffi.string(line, raster.w * PIXEL)
    end
    target:write(text)
  end
  target:write(empty:rep(raster.h - top - h))
  source:close()
  target:close()
  return true
end

---Source pixels for each written one: the nearest, or two apart when the picture is made smaller.
---@param from integer
---@param size integer source pixels
---@param count integer written ones
local function samples(from, size, count)
  local first, second = ffi.new("int32_t[?]", count), ffi.new("int32_t[?]", count)
  local step = size / count
  local offset = step > SHRUNK and 0.25 or 0
  for index = 0, count - 1 do
    local middle = (index + 0.5) * step
    first[index] = from + math.floor(middle - offset * step)
    second[index] = from + math.floor(middle + offset * step)
  end
  return first, second
end

---Mean of four pixels, in each of their four bytes.
local function mean(a, b, c, d)
  local high = bit.tobit(
    bit.band(bit.rshift(a, 2), 0x3F3F3F3F)
      + bit.band(bit.rshift(b, 2), 0x3F3F3F3F)
      + bit.band(bit.rshift(c, 2), 0x3F3F3F3F)
      + bit.band(bit.rshift(d, 2), 0x3F3F3F3F)
  )
  local low = bit.band(a, 0x03030303) + bit.band(b, 0x03030303) + bit.band(c, 0x03030303) + bit.band(d, 0x03030303)
  return bit.tobit(high + bit.band(bit.rshift(low + 0x02020202, 2), 0x07070707))
end

---Cuts out of a picture in memory, for the frames of an animation.
---@param gif ImageView.Gif
---@param crop ImageView.Crop
---@param raster ImageView.Raster
---@param backdrop ImageView.Backdrop
---@return string RGBA
function M.paint(gif, crop, raster, backdrop)
  local canvas, w, h = ffi.cast("const int32_t*", gif.canvas), raster.inner.w, raster.inner.h
  local pixels = ffi.new("int32_t[?]", raster.w * raster.h)
  local left, top = math.floor((raster.w - w) / 2), math.floor((raster.h - h) / 2)
  local plain = PLAIN[backdrop]
  local function at(x, y)
    local pixel = canvas[y * gif.w + x]
    if pixel == 0 then
      pixel = plain or (math.floor(x / CHECKER) + math.floor(y / CHECKER)) % 2 == 0 and LIGHT or DARK
    end
    return bit.tobit(pixel)
  end
  local x1, x2 = samples(crop.x, crop.w, w)
  local y1, y2 = samples(crop.y, crop.h, h)
  for row = 0, h - 1 do
    local start = (top + row) * raster.w + left
    for col = 0, w - 1 do
      local a = at(x1[col], y1[row])
      if x1[col] ~= x2[col] or y1[row] ~= y2[row] then
        a = mean(a, at(x2[col], y1[row]), at(x1[col], y2[row]), at(x2[col], y2[row]))
      end
      pixels[start + col] = a
    end
  end
  return ffi.string(pixels, raster.w * raster.h * PIXEL)
end

return M
