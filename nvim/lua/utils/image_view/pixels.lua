-- Cuts a part out of a decoded picture without leaving Neovim. It takes the nearest pixel, which is
-- fast enough to follow a held key; ImageMagick delivers the smooth version afterwards.
local ffi = require("ffi")

local M = {}

local PIXEL = 4 -- bytes of 8-bit RGBA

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

return M
