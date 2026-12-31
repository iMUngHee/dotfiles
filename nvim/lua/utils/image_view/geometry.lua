-- Which part of a picture a window shows, in image pixels, and how many cells it fills.
local M = {}

---@class ImageView.Pixels
---@field w number
---@field h number

---@class ImageView.Point
---@field x number
---@field y number

---@class ImageView.Grid
---@field cols integer
---@field rows integer

---@class ImageView.Frame
---@field x number left edge, in image pixels
---@field y number top edge, in image pixels
---@field w number visible width, in image pixels
---@field h number visible height, in image pixels
---@field cols integer cells the visible part fills
---@field rows integer
---@field scale number screen pixels per image pixel
---@field center ImageView.Point center of the visible part after clamping

local function clamp(value, low, high)
  return math.max(low, math.min(value, high))
end

local function round(value)
  return math.floor(value + 0.5)
end

---Screen pixels per image pixel at which the whole picture is visible.
---@param img ImageView.Pixels
---@param grid ImageView.Grid
---@param cell ImageView.Pixels
---@param cap? number largest result, so that small pictures are not blown up
---@return number
function M.fit(img, grid, cell, cap)
  return math.min(grid.cols * cell.w / img.w, grid.rows * cell.h / img.h, cap or math.huge)
end

---@param img ImageView.Pixels
---@param grid ImageView.Grid
---@param cell ImageView.Pixels
---@param scale number
---@param center ImageView.Point
---@return ImageView.Frame
function M.frame(img, grid, cell, scale, center)
  local w = math.min(img.w, grid.cols * cell.w / scale)
  local h = math.min(img.h, grid.rows * cell.h / scale)
  local x = clamp(center.x - w / 2, 0, img.w - w)
  local y = clamp(center.y - h / 2, 0, img.h - h)
  -- The small allowance keeps a rounding error from claiming one more cell.
  local function cells(pixels, size, max)
    return clamp(math.ceil(pixels * scale / size - 0.01), 1, max)
  end
  return {
    x = x,
    y = y,
    w = w,
    h = h,
    cols = cells(w, cell.w, grid.cols),
    rows = cells(h, cell.h, grid.rows),
    scale = scale,
    center = { x = x + w / 2, y = y + h / 2 },
  }
end

---@class ImageView.Raster pixels sent for a frame, which the terminal stretches over its cells
---@field w integer
---@field h integer
---@field inner ImageView.Pixels part of it that the picture covers, in the middle

---Every row of cells gets a whole number of pixel rows. The terminal draws row by row and would
---otherwise round, which cuts lines out of small text. A picture shown larger than it is needs
---fewer pixels than the window has.
---@param frame ImageView.Frame
---@param cell ImageView.Pixels
---@param detail number pixels available per image pixel
---@return ImageView.Raster
function M.raster(frame, cell, detail)
  local per_row = math.min(math.floor(cell.h), math.ceil(cell.h * detail / frame.scale - 0.01))
  local ratio = per_row / cell.h
  local h = frame.rows * per_row
  local w = math.max(1, round(frame.cols * cell.w * ratio))
  return {
    w = w,
    h = h,
    inner = {
      w = clamp(round(frame.w * frame.scale * ratio), 1, w),
      h = clamp(round(frame.h * frame.scale * ratio), 1, h),
    },
  }
end

---@class ImageView.Crop
---@field x integer
---@field y integer
---@field w integer
---@field h integer

---The frame in whole pixels of a decoded copy.
---@param frame ImageView.Frame
---@param copy ImageView.Copy
---@return ImageView.Crop
function M.crop(frame, copy)
  local w = clamp(round(frame.w * copy.detail), 1, copy.w)
  local h = clamp(round(frame.h * copy.detail), 1, copy.h)
  return {
    x = clamp(round(frame.x * copy.detail), 0, copy.w - w),
    y = clamp(round(frame.y * copy.detail), 0, copy.h - h),
    w = w,
    h = h,
  }
end

---Center that keeps the image point under `at` where it is when the scale changes.
---@param center ImageView.Point
---@param from number
---@param to number
---@param at ImageView.Point offset from the middle of the window, in screen pixels
---@return ImageView.Point
function M.zoom_center(center, from, to, at)
  return {
    x = center.x + at.x / from - at.x / to,
    y = center.y + at.y / from - at.y / to,
  }
end

return M
