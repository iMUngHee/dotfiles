-- ImageMagick jobs of the picture viewer: read the size, decode once, cut out the visible part.
local M = {}

local TIMEOUT_MS = 30000
-- SVG lengths are CSS pixels, of which an inch has 96.
local SVG_DPI = 96
-- EXIF orientations that turn the picture on its side.
local SIDEWAYS = { LeftTop = true, RightTop = true, RightBottom = true, LeftBottom = true }

---@class ImageView.Info
---@field format string
---@field w integer upright width in pixels
---@field h integer
---@field alpha boolean has transparent parts, or may have
---@field vector boolean

---@param args string[]
---@param done fun(err?: string, out?: string)
local function run(args, done)
  if vim.fn.executable("magick") ~= 1 then
    return vim.schedule(function()
      done("ImageMagick 7 (the `magick` command) is not installed.")
    end)
  end
  vim.system(vim.list_extend({ "magick" }, args), { text = true, timeout = TIMEOUT_MS }, function(result)
    vim.schedule(function()
      if result.code == 0 then
        done(nil, result.stdout)
      else
        -- identify: improper image header `a.png' @ error/png.c/ReadPNGImage/3961.
        local reason = (result.stderr or ""):match("^%S+: (.-) @ ") or vim.trim(result.stderr or "")
        done("ImageMagick cannot read this file: " .. reason)
      end
    end)
  end)
end

---First frame of an animation or an icon set. The brackets are ImageMagick syntax.
local function first(source)
  return source .. "[0]"
end

-- How the files start that the viewer knows, and the ImageMagick reader for each.
local STARTS = {
  { "^\137PNG", "png" },
  { "^\255\216\255", "jpeg" },
  { "^GIF8", "gif" },
  { "^RIFF....WEBP", "webp" },
  { "^BM", "bmp" },
  { "^II[*+]%z", "tiff" },
  { "^MM%z[*+]", "tiff" },
  { "^....ftypavi[fs]", "avif" },
  { "^....ftyp", "heic" },
  { "^%z%z\1%z", "ico" },
  { "^%s*<", "svg" },
  { "^\239\187\191%s*<", "svg" },
}

---Reader for a file by its content, as names are often wrong. ImageMagick would guess by content too,
---but also knows formats that it hands to other programs, such as PostScript to Ghostscript.
---@param path string
---@return string? reader nil for anything that is no picture
function M.reader(path)
  local file = io.open(path, "rb")
  local start = file and file:read(64) or ""
  if file then
    file:close()
  end
  for _, known in ipairs(STARTS) do
    if start:find(known[1]) then
      return known[2]
    end
  end
end

---@param out string
---@return ImageView.Info?
function M.parse_info(out)
  local format, w, h, alpha, orientation = out:match("^(%S+) (%d+) (%d+) (%S+) (%S+)")
  if not format then
    return nil
  end
  w, h = tonumber(w), tonumber(h)
  if SIDEWAYS[orientation] then
    w, h = h, w
  end
  local vector = format == "SVG" or format == "MSVG"
  return {
    format = vector and "SVG" or format,
    w = w,
    h = h,
    alpha = vector or not (alpha == "False" or alpha == "Undefined" or alpha == "Off"),
    vector = vector,
  }
end

---@param source string "<reader>:<path>", whose path has no characters that are ImageMagick syntax
---@param done fun(err?: string, info?: ImageView.Info)
function M.identify(source, done)
  run({ "identify", "-ping", "-format", "%m %w %h %A %[orientation]\n", first(source) }, function(err, out)
    local info = out and M.parse_info(out)
    done(err or (not info and "ImageMagick could not read the size.") or nil, info)
  end)
end

---@alias ImageView.Backdrop "checker"|"white"|"black"

---Transparent parts would show the terminal background, on which a dark drawing vanishes.
---@param backdrop ImageView.Backdrop
local function flatten(backdrop)
  if backdrop == "checker" then
    -- stylua: ignore
    return {
      "(", "+clone", "-alpha", "off", "-tile", "pattern:checkerboard", "-draw", "color 0,0 reset", ")",
      "+swap", "-compose", "Over", "-composite", "-alpha", "off",
    }
  end
  return { "-background", backdrop, "-flatten", "-alpha", "off" }
end

---@param info ImageView.Info
---@param source string
---@param scale number wanted pixels per CSS pixel for an SVG
---@return string[]
local function read(info, source, scale)
  if info.vector then
    return { "-background", "none", "-density", ("%.3f"):format(SVG_DPI * scale), first(source) }
  end
  return { first(source), "-auto-orient", "+repage" }
end

---@class ImageView.Copy the whole picture as 8-bit RGBA, so that each cut-out needs milliseconds
---@field path string
---@field w integer
---@field h integer
---@field detail number pixels of the copy per image pixel

---@param info ImageView.Info
---@param source string
---@param out string
---@param scale number wanted pixels per CSS pixel for an SVG, 1 otherwise
---@param backdrop ImageView.Backdrop
---@param done fun(err?: string, copy?: ImageView.Copy)
function M.decode(info, source, out, scale, backdrop, done)
  local args = read(info, source, scale)
  vim.list_extend(args, info.alpha and flatten(backdrop) or {})
  vim.list_extend(args, { "-colorspace", "sRGB", "-depth", "8", "-write", "rgba:" .. out, "-format", "%w %h", "info:" })
  run(args, function(err, size)
    local w, h = (size or ""):match("(%d+) (%d+)")
    if err or not w then
      return done(err or "ImageMagick reported no size.")
    end
    done(nil, { path = out, w = tonumber(w), h = tonumber(h), detail = tonumber(w) / info.w })
  end)
end

---@param raster ImageView.Raster
---@param out string "rgba:<file>" or "png:<file>"
local function finish(raster, out)
  -- stylua: ignore
  return {
    "-resize", ("%dx%d!"):format(raster.inner.w, raster.inner.h),
    "-alpha", "set", "-background", "none", "-gravity", "center", "-extent", ("%dx%d"):format(raster.w, raster.h),
    "-colorspace", "sRGB", "-depth", "8", out,
  }
end

---The whole picture from its file.
---@param info ImageView.Info
---@param source string
---@param scale number
---@param backdrop ImageView.Backdrop
---@param raster ImageView.Raster
---@param out string
---@param done fun(err?: string)
function M.whole(info, source, scale, backdrop, raster, out, done)
  -- The JPEG reader can skip detail that the window has no room for.
  local args = { "-define", ("jpeg:size=%dx%d"):format(raster.w * 2, raster.h * 2) }
  vim.list_extend(args, read(info, source, scale))
  vim.list_extend(args, info.alpha and flatten(backdrop) or {})
  run(vim.list_extend(args, finish(raster, out)), done)
end

---A part of the decoded copy, smoothed.
---@param copy ImageView.Copy
---@param crop ImageView.Crop
---@param raster ImageView.Raster
---@param out string
---@param done fun(err?: string)
function M.part(copy, crop, raster, out, done)
  -- stylua: ignore
  local args = {
    "-size", ("%dx%d"):format(copy.w, copy.h), "-depth", "8",
    "-extract", ("%dx%d+%d+%d"):format(crop.w, crop.h, crop.x, crop.y), "rgba:" .. copy.path, "+repage",
    "-filter", "Triangle",
  }
  run(vim.list_extend(args, finish(raster, out)), done)
end

return M
