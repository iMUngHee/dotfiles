-- Headless checks for the picture viewer (utils/image_view) with a terminal that records what it is
-- sent, and for the corrections of snacks.nvim in utils/snacks_image.
--   nvim --headless -u NONE --cmd "set rtp^=nvim" -l nvim/tests/image_view_spec.lua
-- Run from the repository root. Prints ALL PASS and exits 0, or lists failures. The viewer cases
-- need ImageMagick 7 and are left out without it.

local here = vim.fn.fnamemodify(debug.getinfo(1, "S").source:sub(2), ":p:h")
local T = dofile(here .. "/harness.lua")
local case, eq, tmpdir, write = T.case, T.eq, T.tmpdir, T.write
vim.opt.rtp:prepend(vim.fs.normalize(vim.fn.fnamemodify(here .. "/..", ":p")))
vim.env.XDG_CACHE_HOME = tmpdir()

local geometry = require("utils.image_view.geometry")
local magick = require("utils.image_view.magick")
local pixels = require("utils.image_view.pixels")
local placeholder = require("utils.image_view.placeholder")
local snacks_image = require("utils.snacks_image")
local viewer = require("utils.image_view")

local function read(path)
  local file = assert(io.open(path, "rb"))
  local data = file:read("*a")
  file:close()
  return data
end

-- Parts --------------------------------------------------------------------------------------

local GRID, CELL = { cols = 100, rows = 50 }, { w = 10, h = 20 }

case("geometry: the whole picture fits, a small one is not blown up", function()
  eq(geometry.fit({ w = 2000, h = 500 }, GRID, CELL), 0.5)
  eq(geometry.fit({ w = 500, h = 2000 }, GRID, CELL), 0.5)
  eq(geometry.fit({ w = 10, h = 10 }, GRID, CELL, 1), 1)
end)

case("geometry: the visible part stays inside the picture", function()
  local img = { w = 4000, h = 2000 }
  local frame = geometry.frame(img, GRID, CELL, 1, { x = 0, y = 5000 })
  eq({ frame.x, frame.y, frame.w, frame.h }, { 0, 1000, 1000, 1000 })
  eq({ frame.cols, frame.rows }, { 100, 50 })
  eq(frame.center, { x = 500, y = 1500 })
end)

case("geometry: every row of cells gets a whole number of pixel rows", function()
  local cell = { w = 9.6, h = 20.4 }
  for _, scale in ipairs({ 0.3, 1, 1.25, 3, 17 }) do
    local frame = geometry.frame({ w = 1600, h = 1000 }, GRID, cell, scale, { x = 800, y = 500 })
    for _, detail in ipairs({ 1, 4, math.huge }) do
      local raster = geometry.raster(frame, cell, detail)
      eq(raster.h % frame.rows, 0, ("scale %s, detail %s"):format(scale, detail))
      eq(raster.inner.w <= raster.w and raster.inner.h <= raster.h, true)
    end
  end
end)

case("geometry: a crop stays inside the decoded copy", function()
  local frame = geometry.frame({ w = 101, h = 51 }, GRID, CELL, 20, { x = 101, y = 51 })
  local copy = { path = "", w = 202, h = 102, detail = 2 }
  local crop = geometry.crop(frame, copy)
  eq({ crop.x + crop.w, crop.y + crop.h }, { 202, 102 })
  eq({ crop.w, crop.h }, { 100, 100 })
end)

case("geometry: zooming keeps the point under the mouse", function()
  local at, from, to = { x = 120, y = -40 }, 0.5, 2
  local center = geometry.zoom_center({ x = 300, y = 200 }, from, to, at)
  eq({ center.x + at.x / to, center.y + at.y / to }, { 300 + at.x / from, 200 + at.y / from })
end)

case("magick: size of an upright photo, a sideways one and an SVG", function()
  local function size(out)
    local info = magick.parse_info(out)
    return info and { info.format, info.w, info.h, info.alpha, info.vector }
  end
  eq(size("JPEG 4000 3000 False TopLeft\n"), { "JPEG", 4000, 3000, false, false })
  eq(size("JPEG 4000 3000 Undefined RightTop\n"), { "JPEG", 3000, 4000, false, false })
  eq(size("PNG 32 16 Blend Undefined\n"), { "PNG", 32, 16, true, false })
  eq(size("MSVG 320 200 Undefined Undefined\n"), { "SVG", 320, 200, true, true })
  eq(size("nothing"), nil)
end)

case("magick: a file is taken for what it holds, and only for a picture", function()
  local dir = tmpdir()
  local function reader(start)
    write(dir .. "/a.png", start)
    return magick.reader(dir .. "/a.png")
  end
  eq(reader("\255\216\255\224 JFIF"), "jpeg")
  eq(reader("RIFF\1\2\3\4WEBPVP8 "), "webp")
  eq({ reader("\0\0\0\28ftypavif"), reader("\0\0\0\24ftypheic") }, { "avif", "heic" })
  eq({ reader("II*\0"), reader("MM\0*"), reader("\0\0\1\0") }, { "tiff", "tiff", "ico" })
  eq({ reader("\n<svg/>"), reader("\239\187\191<?xml?>") }, { "svg", "svg" })
  for _, start in ipairs({ "%!PS-Adobe-3.0", "%PDF-1.7", "push graphic-context", "" }) do
    eq(reader(start), nil, start)
  end
end)

case("pixels: cuts out a part, enlarges it and leaves the edge transparent", function()
  local dir = tmpdir()
  local function px(name)
    return name:rep(4)
  end
  -- a b c d
  -- e f g h
  write(dir .. "/copy", px("a") .. px("b") .. px("c") .. px("d") .. px("e") .. px("f") .. px("g") .. px("h"))
  local copy = { path = dir .. "/copy", w = 4, h = 2, detail = 1 }
  local raster = { w = 6, h = 3, inner = { w = 4, h = 2 } }
  eq(pixels.cut(copy, { x = 1, y = 0, w = 2, h = 2 }, raster, dir .. "/out"), true)
  local none = ("\0"):rep(4)
  local function row(left, right)
    return none .. px(left):rep(2) .. px(right):rep(2) .. none
  end
  eq(read(dir .. "/out"), row("b", "c") .. row("f", "g") .. none:rep(6))
  eq(pixels.cut(copy, { x = 0, y = 0, w = 4, h = 3 }, raster, dir .. "/out"), false, "copy is too short")
end)

case("placeholder: one cell per column", function()
  eq(vim.api.nvim_strwidth(placeholder.row(1, 12)), 12)
  eq(vim.api.nvim_strwidth(placeholder.row(placeholder.MAX, placeholder.MAX)), placeholder.MAX)
end)

case("viewer: pictures of the folder in the order of a file manager", function()
  local dir = tmpdir()
  for _, name in ipairs({ "10.png", "9.PNG", "b.svg", "A.jpg", "notes.md", "png" }) do
    write(dir .. "/" .. name, "")
  end
  vim.fn.mkdir(dir .. "/folder.png")
  eq(viewer.siblings(dir .. "/10.png"), { "9.PNG", "10.png", "A.jpg", "b.svg" })
  eq(
    { viewer.is_picture("/x/A.JPG"), viewer.is_picture("/x/a.svg"), viewer.is_picture("/x/png") },
    { true, false, false }
  )
end)

case("snacks_image: a remote picture is not looked up", function()
  eq(snacks_image.resolve("a.md", "https://example.com/a.png"), "/remote-picture")
  eq(snacks_image.resolve("a.md", "a.png"), nil)
  eq(snacks_image.resolve("a.md", "file:///a.png"), nil)
end)

case("snacks_image: only results older than their source are converted again", function()
  local dir = tmpdir()
  local function job()
    return { src = dir .. "/a.svg", steps = { { file = dir .. "/a.png", done = true } } }
  end
  write(dir .. "/a.svg", "1")
  vim.uv.sleep(20)
  write(dir .. "/a.png", "1")
  local fresh = job()
  eq({ snacks_image.drop_outdated(fresh), fresh.steps[1].done }, { false, true })
  vim.uv.sleep(20)
  write(dir .. "/a.svg", "2")
  local outdated = job()
  eq({ snacks_image.drop_outdated(outdated), outdated.steps[1].done }, { true, false })
  eq(vim.uv.fs_stat(dir .. "/a.png"), nil)
end)

case("snacks_image: a sent picture is held until it has its place, and leaves with the last one", function()
  local log = {}
  local terminal = {
    request = function(keys)
      log[#log + 1] = table.concat({ keys.a, keys.d or "", keys.i, keys.p or "" }, " ")
    end,
  }
  local Image = {
    send = function(self)
      log[#log + 1] = "send " .. self.id
    end,
  }
  snacks_image.keep_pictures(Image, terminal)
  local picture = setmetatable({ id = 7, placements = { [11] = {}, [12] = {} }, sent = true }, { __index = Image })
  picture:send()
  terminal.request({ a = "p", i = 7, p = 11 })
  terminal.request({ a = "p", i = 7, p = 12 })
  eq(log, { "send 7", "p  7 1", "p  7 11", "d i 7 1", "p  7 12" })
  log = {}
  picture:del(11)
  eq({ log, picture.sent }, { { "d i 7 11" }, true })
  picture:del()
  eq({ log, picture.sent }, { { "d i 7 11", "d i 7 12", "d I 7 " }, false })
end)

-- Viewer ---------------------------------------------------------------------------------------

-- What a crashed session leaves behind. Links in it lead to files that must stay.
local CACHE = vim.fs.joinpath(vim.fn.stdpath("cache"), "image-view")
local kept = tmpdir() .. "/kept.png"
write(kept, "kept")
vim.fn.mkdir(CACHE .. "/999999999", "p")
write(CACHE .. "/999999999/1-1.pixels", "old")
vim.uv.fs_symlink(kept, CACHE .. "/999999999/1-link")

local sent = {}
local pictures = true
local remote = false
viewer.setup({
  terminal = {
    detect = function(done)
      done()
    end,
    shows_pictures = function()
      return pictures
    end,
    remote = function()
      return remote
    end,
    cell = function()
      return { w = 10, h = 20, scale = 1 }
    end,
    request = function(keys)
      sent[#sent + 1] = keys
    end,
  },
})

local function count(action)
  return #vim.tbl_filter(function(keys)
    return keys.a == action
  end, sent)
end

---Waits until the terminal got this many pictures.
local function drawn(times)
  vim.wait(10000, function()
    return count("T") >= times
  end, 10)
  eq(count("T"), times, "pictures sent")
end

local function text(buf)
  return table.concat(vim.api.nvim_buf_get_lines(buf or 0, 0, -1, false), "\n")
end

local function draw(path, size, color)
  local plain = tmpdir() .. "/a.png"
  local result = vim.system({ "magick", "-size", size, "xc:" .. color, plain }):wait()
  eq(result.code, 0, result.stderr)
  assert(vim.uv.fs_copyfile(plain, path))
end

local function press(keys)
  vim.api.nvim_feedkeys(vim.keycode(keys), "mx", false)
end

local function title(part)
  eq(vim.wo.winbar:find(part, 1, true) ~= nil, true, vim.wo.winbar)
end

local function own_files()
  return vim.fn.readdir(vim.fs.joinpath(CACHE, tostring(vim.fn.getpid())))
end

local function open(path)
  sent = {}
  vim.cmd.edit(vim.fn.fnameescape(path))
end

local function viewer_case(name, fn)
  if vim.fn.executable("magick") ~= 1 then
    return print("left out, no ImageMagick 7: " .. name)
  end
  case(name, function()
    fn(tmpdir())
    vim.cmd("silent! only | %bwipeout!")
  end)
end

case("viewer: removes what a crashed session left, not what it links to", function()
  vim.wait(2000, function()
    return vim.uv.fs_stat(CACHE .. "/999999999") == nil
  end, 10)
  eq(vim.uv.fs_stat(CACHE .. "/999999999"), nil)
  eq(read(kept), "kept")
end)

viewer_case("viewer: a picture opens in the window, zooms and cannot be overwritten", function(dir)
  local path = dir .. "/a [1].png"
  draw(path, "3000x1000", "red")
  local before = read(path)
  open(path)
  drawn(1)
  local first = sent[#sent]
  eq({ first.a, first.U, first.f }, { "T", 1, 32 })
  local file = vim.base64.decode(first.data)
  eq(#read(file), first.s * first.v * 4, "size of the pixels sent")
  title("PNG 3000×1000")

  press("1")
  vim.wait(10000, function()
    return count("T") >= 2
  end, 10)
  title(" 100%%")

  vim.cmd("silent! write")
  eq(read(path) == before, true, "file unchanged")

  vim.cmd("bwipeout!")
  eq(sent[#sent].a, "d", "picture removed from the terminal")
  vim.wait(2000, function()
    return vim.uv.fs_stat(file) == nil
  end, 10)
  eq(own_files(), {}, "pixels removed")
  eq(read(path) == before, true, "file still there")
end)

viewer_case("viewer: a text can still be written to a name of a picture", function(dir)
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { "<svg/>" })
  vim.cmd("silent write " .. dir .. "/a.ico")
  eq(read(dir .. "/a.ico"), "<svg/>\n")
end)

viewer_case("viewer: names with pattern characters show their own file", function(dir)
  local names = {
    ["photo [1].png"] = "photo 1.png",
    ["a{1,2}.png"] = "a1.png",
    ["f%03d.png"] = "f000.png",
    ["my%20drawing.png"] = "my 0rawing.png",
    ["$HOME~ #1.png"] = "x.png",
  }
  for name, other in pairs(names) do
    draw(dir .. "/" .. name, "31x32", "red")
    draw(dir .. "/" .. other, "10x10", "blue")
  end
  for name in pairs(names) do
    open(dir .. "/" .. name)
    drawn(1)
    title("PNG 31×32")
    vim.cmd("bwipeout!")
  end
end)

viewer_case("viewer: a picture that is drawn again shows up by itself", function(dir)
  draw(dir .. "/a.png", "30x30", "red")
  open(dir .. "/a.png")
  drawn(1)
  draw(dir .. "/a.png", "60x40", "blue")
  drawn(2)
  title("60×40")
end)

viewer_case("viewer: a file that changes under a held key is drawn again", function(dir)
  local path = dir .. "/a.png"
  draw(path, "3000x1000", "red")
  open(path)
  drawn(1)
  press("+++")
  vim.wait(10000, function()
    return count("T") >= 3
  end, 10)
  -- A size that takes long to read, as for an SVG with many shapes.
  local identify = magick.identify
  magick.identify = function(source, done)
    vim.defer_fn(function()
      identify(source, done)
    end, 300)
  end
  draw(path, "2000x1000", "blue")
  for step = 1, 25 do
    press(step % 2 == 0 and "h" or "l")
    vim.wait(30)
  end
  vim.wait(10000, function()
    return vim.wo.winbar:find("2000×1000", 1, true) ~= nil
  end, 10)
  magick.identify = identify
  title("2000×1000")
  sent = {}
  press("+")
  vim.wait(10000, function()
    return count("T") >= 2
  end, 10)
  eq(count("T"), 2, "quick and smooth picture")
end)

viewer_case("viewer: a file that changes while the window is resized is drawn again", function(dir)
  local path = dir .. "/a.png"
  draw(path, "3000x1000", "red")
  open(path)
  drawn(1)
  local identify, whole = magick.identify, magick.whole
  local function resize(width)
    vim.cmd("vertical resize " .. width)
    vim.api.nvim_exec_autocmds("VimResized", {})
    vim.wait(20)
  end
  vim.cmd("botright vnew | wincmd p")
  -- One drawing runs and one waits when the file changes, and its size takes long to read.
  local finish
  magick.whole = function(info, source, scale, backdrop, raster, out, done)
    whole(info, source, scale, backdrop, raster, out, function(err)
      finish = finish or function()
        done(err)
      end
    end)
  end
  resize(50)
  resize(40)
  local proceed
  magick.identify = function(source, done)
    proceed = function()
      identify(source, done)
    end
  end
  draw(path, "2000x1000", "blue")
  vim.wait(5000, function()
    return proceed ~= nil and finish ~= nil
  end, 10)
  magick.identify, magick.whole = identify, whole
  pcall(finish)
  press("+")
  proceed()
  vim.wait(10000, function()
    return vim.wo.winbar:find("2000×1000", 1, true) ~= nil
  end, 10)
  drawn(2)
  resize(30)
  drawn(3)
end)

viewer_case("viewer: does not follow a link that a crashed session left under the same number", function(dir)
  draw(dir .. "/a.png", "31x32", "red")
  draw(dir .. "/old.png", "77x77", "blue")
  open(dir .. "/a.png")
  drawn(1)
  local id = sent[1].i
  vim.cmd("bwipeout!")
  vim.uv.fs_symlink(dir .. "/old.png", vim.fs.joinpath(CACHE, tostring(vim.fn.getpid()), (id + 1) .. "-link"))
  open(dir .. "/a.png")
  drawn(1)
  eq(sent[1].i, id + 1)
  title("PNG 31×32")
end)

viewer_case("viewer: a zoom that fails says so and goes back", function(dir)
  draw(dir .. "/a.png", "3000x1000", "red")
  open(dir .. "/a.png")
  drawn(1)
  local before, decode, notify, said = vim.wo.winbar, magick.decode, vim.notify, nil
  magick.decode = function(_, _, _, _, _, done)
    done("out of memory")
  end
  vim.notify = function(text)
    said = text
  end
  press("+")
  magick.decode, vim.notify = decode, notify
  eq({ said, vim.wo.winbar }, { "out of memory", before })
end)

viewer_case("viewer: a terminal on another machine gets the picture itself", function(dir)
  remote = true
  draw(dir .. "/a.png", "300x200", "red")
  open(dir .. "/a.png")
  drawn(1)
  remote = false
  eq({ sent[1].t, sent[1].f, sent[#sent].m }, { "d", 100, 0 })
  local parts = vim.tbl_map(function(keys)
    return keys.data
  end, sent)
  eq(vim.base64.decode(table.concat(parts)):sub(1, 4), "\137PNG")
end)

viewer_case("viewer: draws again for another backdrop and after a suspend", function(dir)
  write(dir .. "/a.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"/>')
  open("image://" .. dir .. "/a.svg")
  drawn(1)
  local function first_pixel()
    return read(vim.base64.decode(sent[#sent].data)):byte(1)
  end
  press("b")
  drawn(2)
  eq(first_pixel(), 255, "white")
  press("b")
  drawn(3)
  eq(first_pixel(), 0, "black")
  vim.api.nvim_exec_autocmds("VimResume", {})
  drawn(4)
end)

viewer_case("viewer: next picture goes around and takes SVG files along", function(dir)
  draw(dir .. "/1 a%b#c [1].png", "30x30", "red")
  write(
    dir .. "/2.svg",
    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="9" height="9"/></svg>'
  )
  open(dir .. "/1 a%b#c [1].png")
  drawn(1)
  press("n")
  eq(vim.api.nvim_buf_get_name(0), "image://" .. dir .. "/2.svg")
  drawn(2)
  press("n")
  eq(vim.fs.normalize(vim.api.nvim_buf_get_name(0), { plain = true }), dir .. "/1 a%b#c [1].png")
  drawn(3)
end)

viewer_case("viewer: the picture of an SVG opens beside its text and closes again", function(dir)
  write(
    dir .. "/a.svg",
    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="9" height="9"/></svg>'
  )
  open(dir .. "/a.svg")
  local buf = vim.api.nvim_get_current_buf()
  viewer.toggle_beside(buf)
  drawn(1)
  eq({ #vim.api.nvim_list_wins(), vim.api.nvim_get_current_buf() }, { 2, buf })
  viewer.toggle_beside(buf)
  eq(#vim.api.nvim_list_wins(), 1)
end)

viewer_case("viewer: a file finder shows a preview that got its window without events", function(dir)
  draw(dir .. "/a.png", "30x30", "red")
  draw(dir .. "/b.png", "30x30", "blue")
  sent = {}
  local buffers = {}
  -- What telescope.nvim does for each entry.
  local function select(name)
    local buf = buffers[name] or vim.api.nvim_create_buf(false, true)
    local known = buffers[name]
    buffers[name] = buf
    vim.schedule(function()
      vim.cmd("noautocmd buffer " .. buf)
    end)
    if not known then
      viewer.preview(buf, dir .. "/" .. name)
    end
    vim.schedule(function()
      vim.api.nvim_exec_autocmds("User", { pattern = "TelescopePreviewerLoaded" })
    end)
  end
  select("a.png")
  drawn(1)
  select("b.png")
  drawn(2)
  eq(count("d"), 1, "hidden preview leaves the terminal")
  select("a.png")
  drawn(3)
  eq(vim.wo.winbar, "")
end)

viewer_case("viewer: says why there is no picture", function(dir)
  local function shows(part)
    vim.wait(10000, function()
      return text():find(part, 1, true) ~= nil
    end, 10)
    eq(text():find(part, 1, true) ~= nil, true, text())
  end
  write(dir .. "/broken.png", "\137PNG and no more")
  open(dir .. "/broken.png")
  shows("ImageMagick cannot read this file")
  write(dir .. "/script.png", "%!PS")
  open(dir .. "/script.png")
  shows("This file is no picture")
  open(dir .. "/missing.png")
  shows("There is no such file.")
  pictures = false
  draw(dir .. "/a.png", "30x30", "red")
  open(dir .. "/a.png")
  shows("This terminal cannot show pictures.")
  pictures = true
  eq(count("T"), 0)
end)

viewer_case("viewer: hides the cursor on the picture only, also when no shape is set", function(dir)
  draw(dir .. "/a.png", "30x30", "red")
  for _, shape in ipairs({ "", "i:ver25" }) do
    vim.o.guicursor = shape
    open(dir .. "/a.png")
    eq(vim.o.guicursor:find("ImageViewCursor", 1, true) ~= nil, true, vim.o.guicursor)
    vim.cmd("enew")
    vim.wait(1000, function()
      return vim.o.guicursor == shape
    end, 10)
    eq(vim.o.guicursor, shape)
    vim.cmd("silent! %bwipeout!")
  end
end)

T.report()
