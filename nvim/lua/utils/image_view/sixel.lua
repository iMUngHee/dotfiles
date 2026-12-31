-- Writes pixels as Sixel, for terminals without the kitty graphics protocol such as Windows Terminal.
-- https://vt100.net/docs/vt3xx-gp/chapter14.html
local bit = require("bit")
local buffer = require("string.buffer")
local ffi = require("ffi")

local M = {}

local BAND = 6 -- pixel rows that one row of characters holds
local MAX_COLORS = 256 -- what Windows Terminal keeps
-- Colors are told apart by the upper 7 bits of red, green and blue. Sixel itself has 101 steps.
local KEYS = 2 ^ 21
local NONE = -1

-- Working space, shared by all pictures: only one is written at a time.
local counts = ffi.new("int32_t[?]", KEYS) -- pixels of each color, then its place in the palette
local head, tail = ffi.new("int32_t[?]", MAX_COLORS), ffi.new("int32_t[?]", MAX_COLORS)
ffi.fill(tail, MAX_COLORS * 4, 0xFF)

---@param pixel integer RGBA as the bytes lie in memory
local function key_of(pixel)
  local red, green = bit.band(pixel, 0xFE), bit.band(bit.rshift(pixel, 2), 0x3F80)
  return bit.bor(bit.rshift(red, 1), green, bit.band(bit.rshift(pixel, 3), 0x1FC000))
end

---@class ImageView.ColorBox some of the colors, next to each other in the list of all
---@field from integer
---@field to integer
---@field mean number[] by channel
---@field shift integer selects the channel in which the colors differ most
---@field cut number value of that channel at which to divide them
---@field error number what showing all of them as one color would cost

---@param colors ffi.cdata* int32_t[]
---@return ImageView.ColorBox
local function new_box(colors, from, to)
  local total, r, g, b, rr, gg, bb = 0, 0, 0, 0, 0, 0, 0
  for index = from, to - 1 do
    local key = colors[index]
    local count = counts[key]
    local x, y, z = bit.band(key, 127), bit.band(bit.rshift(key, 7), 127), bit.rshift(key, 14)
    total = total + count
    r, g, b = r + x * count, g + y * count, b + z * count
    rr, gg, bb = rr + x * x * count, gg + y * y * count, bb + z * z * count
  end
  local mean = { r / total, g / total, b / total }
  local spread = { rr - r * mean[1], gg - g * mean[2], bb - b * mean[3] }
  local widest = 1
  for channel = 2, 3 do
    if spread[channel] > spread[widest] then
      widest = channel
    end
  end
  -- stylua: ignore
  return {
    from = from, to = to, mean = mean, shift = (widest - 1) * 7, cut = mean[widest],
    error = to - from > 1 and spread[widest] or 0,
  }
end

---@param colors ffi.cdata*
---@param box ImageView.ColorBox
---@return integer start of the second part
local function divide(colors, box)
  local low, high = box.from, box.to - 1
  while low <= high do
    local key = colors[low]
    if bit.band(bit.rshift(key, box.shift), 127) <= box.cut then
      low = low + 1
    else
      colors[low], colors[high] = colors[high], key
      high = high - 1
    end
  end
  return low
end

---Counts the colors and returns a list of them.
---@return ffi.cdata* colors int32_t[]
---@return integer amount
local function list_colors(pixels, size)
  local colors, amount = ffi.new("int32_t[?]", math.min(size, KEYS)), 0
  local last, run = 0, 0
  local function add()
    if run > 0 and bit.rshift(last, 24) ~= 0 then
      local key = key_of(last)
      if counts[key] == 0 then
        colors[amount], amount = key, amount + 1
      end
      counts[key] = counts[key] + run
    end
  end
  for index = 0, size - 1 do
    local pixel = pixels[index]
    if pixel == last then
      run = run + 1
    else
      add()
      last, run = pixel, 1
    end
  end
  add()
  return colors, amount
end

---Finds the colors to use, and leaves in `counts` which of them stands for each color.
---@param out string.buffer
local function write_palette(out, colors, amount)
  local boxes = amount > 0 and { new_box(colors, 0, amount) } or {}
  while #boxes > 0 and #boxes < MAX_COLORS do
    local worst = 1
    for index = 2, #boxes do
      if boxes[index].error > boxes[worst].error then
        worst = index
      end
    end
    local box = boxes[worst]
    local middle = box.error > 0 and divide(colors, box) or box.to
    if middle == box.to or middle == box.from then
      break
    end
    boxes[worst] = new_box(colors, box.from, middle)
    boxes[#boxes + 1] = new_box(colors, middle, box.to)
  end
  for index, box in ipairs(boxes) do
    local percent = {}
    for channel = 1, 3 do
      percent[channel] = math.floor(box.mean[channel] * 100 / 127 + 0.5)
    end
    out:putf("#%d;2;%d;%d;%d", index - 1, percent[1], percent[2], percent[3])
    for place = box.from, box.to - 1 do
      counts[colors[place]] = index - 1
    end
  end
end

---@param out ffi.cdata* uint8_t*
---@return integer end of the number
local function write_number(out, at, value)
  if value >= 10 then
    at = write_number(out, at, math.floor(value / 10))
  end
  out[at] = 48 + value % 10
  return at + 1
end

---@param sixel integer six pixels, the lowest bit on top
local function write_run(out, at, sixel, times)
  if times > 3 then
    out[at] = 33 -- !
    at = write_number(out, at + 1, times)
    times = 1
  end
  for _ = 1, times do
    out[at], at = 63 + sixel, at + 1
  end
  return at
end

---@param data ffi.cdata*|string RGBA; a pixel with alpha 0 leaves what the terminal shows there
---@param w integer
---@param h integer
---@return string
function M.encode(data, w, h)
  local pixels = ffi.cast("const int32_t*", data)
  local out = buffer.new(w * h / 2)
  -- The second parameter keeps the pixels that are not set, the raster attributes are for square ones.
  out:putf('\027P0;1;0q"1;1;%d;%d', w, h)
  local colors, amount = list_colors(pixels, w * h)
  write_palette(out, colors, amount)
  -- The pixels of a band by color: for each a chain of the columns it appears in.
  local column = ffi.new("int32_t[?]", w * BAND)
  local sixel = ffi.new("uint8_t[?]", w * BAND)
  local after = ffi.new("int32_t[?]", w * BAND)
  local used = ffi.new("int32_t[?]", MAX_COLORS)
  for top = 0, h - 1, BAND do
    local links, amount_used = 0, 0
    local rows = math.min(BAND, h - top)
    for x = 0, w - 1 do
      for row = 0, rows - 1 do
        local pixel = pixels[(top + row) * w + x]
        if bit.rshift(pixel, 24) ~= 0 then
          local color = counts[key_of(pixel)]
          local last = tail[color]
          if last ~= NONE and column[last] == x then
            sixel[last] = bit.bor(sixel[last], bit.lshift(1, row))
          else
            column[links], sixel[links], after[links] = x, bit.lshift(1, row), NONE
            if last == NONE then
              head[color], used[amount_used] = links, color
              amount_used = amount_used + 1
            else
              after[last] = links
            end
            tail[color], links = links, links + 1
          end
        end
      end
    end
    -- Each link takes a gap and its own character, each color its number and a carriage return.
    local text, at = out:reserve(links * 8 + amount_used * 16 + 1), 0
    for index = 0, amount_used - 1 do
      local color = used[index]
      text[at] = 35 -- #
      at = write_number(text, at + 1, color)
      local link, x = head[color], 0
      while link ~= NONE do
        if column[link] > x then
          at = write_run(text, at, 0, column[link] - x)
        end
        local start, value = column[link], sixel[link]
        x = start + 1
        link = after[link]
        while link ~= NONE and column[link] == x and sixel[link] == value do
          x = x + 1
          link = after[link]
        end
        at = write_run(text, at, value, x - start)
      end
      tail[color] = NONE
      text[at], at = 36, at + 1 -- $
    end
    text[at] = 45 -- -
    out:commit(at + 1)
  end
  for index = 0, amount - 1 do
    counts[colors[index]] = 0
  end
  return out:put("\027\\"):get()
end

return M
