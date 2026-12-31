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
vim.env.XDG_RUNTIME_DIR = tmpdir()

local ffi = require("ffi")
local files = require("utils.image_view.files")
local geometry = require("utils.image_view.geometry")
local gif = require("utils.image_view.gif")
local magick = require("utils.image_view.magick")
local pixels = require("utils.image_view.pixels")
local placeholder = require("utils.image_view.placeholder")
local player = require("utils.image_view.player")
local sixel = require("utils.image_view.sixel")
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

-- A GIF of 4 colors that the decoder needs no other program for ------------------------------

local RED, GREEN, BLUE, WHITE = "\255\0\0", "\0\255\0", "\0\0\255", "\255\255\255"

local function u16(value)
  return string.char(value % 256, math.floor(value / 256))
end

---Indices as the codes of a GIF. A clear code after every second one keeps them 3 bits wide.
local function compress(indices)
  local bits, bytes = {}, {}
  local function code(value)
    for bit = 0, 2 do
      bits[#bits + 1] = math.floor(value / 2 ^ bit) % 2
    end
  end
  for index, value in ipairs(indices) do
    if index % 2 == 1 then
      code(4)
    end
    code(value)
  end
  code(5)
  for start = 1, #bits, 8 do
    local byte = 0
    for bit = 0, 7 do
      byte = byte + (bits[start + bit] or 0) * 2 ^ bit
    end
    bytes[#bytes + 1] = string.char(byte)
  end
  return "\2" .. string.char(#bytes) .. table.concat(bytes) .. "\0"
end

---@param frames {x: integer, y: integer, w: integer, h?: integer, pixels: integer[], ms?: integer, dispose?: integer, transparent?: integer, interlaced?: boolean, colors?: string}[]
local function gif_file(w, h, frames)
  local out = { "GIF89a", u16(w), u16(h), "\129\0\0", RED, GREEN, BLUE, WHITE }
  for _, frame in ipairs(frames) do
    local flags = (frame.dispose or 0) * 4 + (frame.transparent and 1 or 0)
    out[#out + 1] = "!\249\4" .. string.char(flags) .. u16((frame.ms or 100) / 10)
    out[#out + 1] = string.char(frame.transparent or 0) .. "\0"
    out[#out + 1] = "," .. u16(frame.x) .. u16(frame.y) .. u16(frame.w) .. u16(frame.h or #frame.pixels / frame.w)
    out[#out + 1] = string.char((frame.colors and 129 or 0) + (frame.interlaced and 64 or 0)) .. (frame.colors or "")
    out[#out + 1] = compress(frame.pixels)
  end
  return table.concat(out) .. ";"
end

---The canvas as one letter for each pixel.
local function canvas(picture)
  local letters = { [0] = ".", [0xFF0000FF] = "r", [0xFF00FF00] = "g", [0xFFFF0000] = "b", [0xFFFFFFFF] = "w" }
  local text = {}
  for index = 0, picture.w * picture.h - 1 do
    text[#text + 1] = letters[tonumber(picture.canvas[index])] or "?"
  end
  return table.concat(text)
end

case("gif: a frame leaves, clears or takes back what it drew", function()
  local picture = gif.open(gif_file(3, 1, {
    { x = 0, y = 0, w = 3, pixels = { 0, 0, 0 }, ms = 40 },
    { x = 1, y = 0, w = 2, pixels = { 1, 3 }, transparent = 3, dispose = 3 },
    { x = 0, y = 0, w = 1, pixels = { 2 }, dispose = 2, ms = 10 },
    { x = 2, y = 0, w = 1, pixels = { 0 }, colors = WHITE .. RED .. RED .. RED },
  }))
  eq({ picture.w, picture.h, picture.frames }, { 3, 1, 4 })
  local seen = {}
  for _ = 1, 5 do
    seen[#seen + 1] = picture:next()
    seen[#seen + 1] = canvas(picture)
  end
  -- 10 ms would be too fast to see, and browsers take it for 100 as well.
  eq(seen, { 40, "rrr", 100, "rgr", 100, "brr", 100, ".rw", 40, "rrr" })
end)

case("gif: rows of an interlaced frame go to their places", function()
  local picture = gif.open(gif_file(1, 9, {
    { x = 0, y = 0, w = 1, pixels = { 0, 0, 1, 2, 2, 3, 3, 3, 3 }, interlaced = true },
  }))
  picture:next()
  eq(canvas(picture), "rwbwgwbwr")
end)

case("gif: a damaged file shows what there is", function()
  local whole = gif_file(2, 2, {
    { x = 0, y = 0, w = 2, pixels = { 0, 1, 2, 3 } },
    { x = 1, y = 1, w = 5, pixels = { 0, 1, 2, 3, 0, 1, 2, 3, 0, 1 } },
  })
  for length = 0, #whole do
    local picture = gif.open(whole:sub(1, length))
    for _ = 1, picture and 3 or 0 do
      picture:next()
    end
  end
  eq(gif.open("GIF89a" .. u16(65535) .. u16(65535) .. "\0\0\0" .. ("\0"):rep(9)), nil, "size that is made up")
end)

case("gif: frames that claim to be huge take no more memory than the picture needs", function()
  local function megabytes(interlaced)
    local frame = { x = 0, y = 0, w = 8000, h = 8000, pixels = { 0, 1, 2 }, interlaced = interlaced }
    local data = gif_file(3, 1, { frame, frame, frame, frame })
    collectgarbage()
    local before = collectgarbage("count")
    local picture = gif.open(data)
    for _ = 1, 4 do
      picture:next()
    end
    eq(canvas(picture), "rgb")
    return math.floor((collectgarbage("count") - before) / 1024)
  end
  eq(megabytes(), 0)
  -- The first row of an interlaced frame may lie anywhere in the data, so all of it has room, but once.
  eq(megabytes(true) <= 8000 * 8000 / 1024 ^ 2 + 1, true)
end)

case("pixels: a frame is averaged when it gets smaller, on the backdrop where it is transparent", function()
  local picture = gif.open(gif_file(4, 2, {
    { x = 0, y = 0, w = 4, pixels = { 0, 3, 1, 1, 0, 3, 1, 1 }, transparent = 1 },
  }))
  picture:next()
  local whole = { x = 0, y = 0, w = 4, h = 2 }
  local function paint(raster, backdrop)
    return pixels.paint(picture, whole, raster, backdrop):gsub(".", function(byte)
      return ("%02x"):format(byte:byte())
    end)
  end
  eq({ paint({ w = 3, h = 1, inner = { w = 2, h = 1 } }, "black") }, { "ff8080ff" .. "000000ff" .. "00000000", 12 })
  local same = paint({ w = 4, h = 2, inner = { w = 4, h = 2 } }, "white")
  eq(same, ("ff0000ff" .. "ffffffff" .. "ffffffff" .. "ffffffff"):rep(2))
end)

case("player: shows each frame for its time", function()
  local picture = gif.open(gif_file(1, 1, {
    { x = 0, y = 0, w = 1, pixels = { 0 }, ms = 200 },
    { x = 0, y = 0, w = 1, pixels = { 1 }, ms = 50 },
  }))
  local shown, start = {}, vim.uv.now()
  local animation = player.new(picture, function()
    shown[#shown + 1] = { canvas(picture), vim.uv.now() - start }
  end)
  animation:play()
  vim.wait(2000, function()
    return #shown == 2
  end, 5)
  animation:close()
  eq({ shown[1][1], shown[2][1] }, { "g", "r" })
  eq({ shown[1][2] >= 195, shown[2][2] - shown[1][2] >= 45 }, { true, true }, vim.inspect(shown))
end)

case("sixel: one chain of characters for each color and band, transparent pixels left out", function()
  local r, b, none = "\255\0\0\255", "\0\0\255\255", "\0\0\0\0"
  local top = r:rep(5) .. none .. b
  -- Seven rows make two bands.
  local text = sixel.encode(top:rep(6) .. none:rep(6) .. b, 7, 7)
  local first, second = text:match("#(%d);2;100;0;0"), text:match("#(%d);2;0;0;100")
  eq(vim.startswith(text, '\027P0;1;0q"1;1;7;7#'), true, text)
  local drawing = ("#%s!5~$#%s!6?~$-#%s!6?@$-\027\\"):format(first, second, second)
  eq(text:sub(-#drawing), drawing)
end)

case("sixel: more colors than the terminal keeps are brought together", function()
  local row = {}
  for value = 0, 1023 do
    row[#row + 1] = string.char(value % 256, math.floor(value / 4), 255 - value % 256, 255)
  end
  local text = sixel.encode(table.concat(row), 1024, 1)
  local _, colors = text:gsub("#%d+;2;", "")
  eq(colors, 256)
  eq(sixel.encode(table.concat(row), 1024, 1) == text, true, "the next picture does not see the last one")
end)

case("placeholder: one cell per column", function()
  eq(vim.api.nvim_strwidth(placeholder.row(1, 12)), 12)
  eq(vim.api.nvim_strwidth(placeholder.row(placeholder.MAX, placeholder.MAX)), placeholder.MAX)
end)

case("files: pictures of the folder in the order of a file manager", function()
  local dir = tmpdir()
  for _, name in ipairs({ "10.png", "9.PNG", "b.svg", "A.jpg", "notes.md", "png" }) do
    write(dir .. "/" .. name, "")
  end
  vim.fn.mkdir(dir .. "/folder.png")
  eq(files.siblings(dir .. "/10.png"), { "9.PNG", "10.png", "A.jpg", "b.svg" })
  eq({ files.is_picture("/x/A.JPG"), files.is_picture("/x/a.svg"), files.is_picture("/x/png") }, { true, false, false })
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

-- Terminal -------------------------------------------------------------------------------------

---Runs `fn` with a new utils/image_view/terminal in a terminal that says this about itself.
---@param known table what snacks.nvim finds out
---@param fn fun(terminal: ImageView.Terminal, answer: fun(sequence: string), asked: string[])
local function in_terminal(known, fn)
  local send, tmux, asked = vim.api.nvim_ui_send, vim.env.TMUX, {}
  vim.env.TMUX = nil
  vim.api.nvim_ui_send = function(sequence)
    asked[#asked + 1] = sequence
  end
  package.loaded.snacks = {
    image = {
      terminal = {
        env = function()
          return known
        end,
        detect = function() end,
        size = function()
          return { cell_width = known.cell or 0, cell_height = 21, scale = 1.5 }
        end,
      },
    },
  }
  package.loaded["utils.image_view.terminal"] = nil
  local ok, err = pcall(fn, require("utils.image_view.terminal"), function(sequence)
    vim.api.nvim_exec_autocmds("TermResponse", { data = { sequence = sequence } })
  end, asked)
  vim.api.nvim_ui_send, vim.env.TMUX = send, tmux
  package.loaded.snacks, package.loaded["utils.image_view.terminal"] = nil, nil
  assert(ok, err)
end

---@param known table
---@param sequence? string
local function kind_of(known, sequence)
  local kinds = {}
  in_terminal(known, function(terminal, answer)
    for _ = 1, 2 do
      terminal.detect(function(kind)
        kinds[#kinds + 1] = kind
      end)
    end
    answer("\027P>|a name\027\\")
    if sequence then
      answer(sequence)
    end
    vim.wait(3000, function()
      return #kinds == 2
    end, 10)
  end)
  return kinds
end

case("terminal: known by its placeholders or by its answer", function()
  eq(kind_of({ placeholders = true }, "\027[?62;22c"), { "kitty", "kitty" })
  eq(kind_of({}, "\027[?61;4;6;7;14;21;22;23;24;28;32;42;52c"), { "sixel", "sixel" }, "Windows Terminal")
  eq(kind_of({}, "\027[?64;14;22;24c"), { "none", "none" }, "14 and 24 do not stand for Sixel")
  eq(kind_of({}), { "none", "none" }, "no answer")
end)

case("terminal: the next picture waits for an answer, and only for a while if there is none", function()
  local function wait_for(terminal)
    local start, waited = vim.uv.hrtime(), nil
    terminal.settled(function()
      waited = math.floor((vim.uv.hrtime() - start) / 1e6)
    end)
    return function(ms)
      vim.wait(ms, function()
        return waited ~= nil
      end, 5)
      return waited
    end
  end
  in_terminal({}, function(terminal, answer, asked)
    local waited = wait_for(terminal)
    -- Neovim waits for one answer about the attributes when it quits. A second one goes to the shell.
    eq(asked, { "\027P$q q\027\\" })
    answer("\027[?62;4;22c")
    answer("\027P1$r0;38:2::1:2:3m")
    eq(waited(150), nil, "those are answers to Neovim")
    answer("\027P1$r2 q")
    eq(waited(150) ~= nil, true)
  end)
  in_terminal({}, function(terminal, _, asked)
    eq(wait_for(terminal)(3000) >= 900, true)
    eq(wait_for(terminal)(3000) < 900, true, "the second one")
    eq(#asked, 2)
  end)
end)

---Shortens what the module waits for.
---@param by integer
---@param fn fun()
local function hurried(by, fn)
  local new_timer = vim.uv.new_timer
  vim.uv.new_timer = function()
    local timer = new_timer()
    return {
      start = function(_, ms, again, run)
        timer:start(math.floor(ms / by), again, run)
      end,
      is_closing = function()
        return timer:is_closing()
      end,
      close = function()
        timer:close()
      end,
    }
  end
  fn()
  vim.uv.new_timer = new_timer
end

case("terminal: one answer that never comes does not slow the pictures after it", function()
  in_terminal({}, function(terminal, answer)
    local done = 0
    local function picture(answered)
      hurried(20, function()
        terminal.settled(function()
          done = done + 1
        end)
      end)
      if answered then
        answer("\027P1$r2 q")
      end
      local before, start = done, vim.uv.hrtime()
      vim.wait(2000, function()
        return done > before
      end, 5)
      return (vim.uv.hrtime() - start) / 1e6
    end
    picture(true)
    eq(picture(false) > 200, true, "waits for the lost one")
    eq(picture(true) < 100, true, "the next one")
  end)
end)

---@param first integer ms that the terminal takes for the first picture, ten times as fast as in life
---@param later integer for each one after it
local function behind_after_a_while(first, later)
  local behind = 0
  in_terminal({}, function(terminal, answer)
    local over, takes, free, unanswered = false, first, 0, 0
    vim.api.nvim_ui_send = function()
      vim.uv.update_time()
      local now = vim.uv.now()
      free = math.max(free, now) + takes
      takes, behind = later, free - now
      local wait = behind
      unanswered = unanswered + 1
      vim.schedule(function()
        vim.defer_fn(function()
          unanswered = unanswered - 1
          answer("\027P1$r2 q")
        end, wait)
      end)
    end
    local function picture()
      if not over then
        hurried(10, function()
          terminal.settled(picture)
        end)
      end
    end
    picture()
    vim.wait(3500, function()
      return false
    end)
    over = true
    vim.wait(3000, function()
      return unanswered == 0
    end)
  end)
  return behind
end

case("terminal: catches up after a slow first picture, and with one that is always slow", function()
  local once, always = behind_after_a_while(150, 20), behind_after_a_while(200, 200)
  eq({ once < 100, always < 300 }, { true, true }, ("ms behind: %d, %d"):format(once, always))
end)

case("terminal: size of a cell, also when nobody can tell it", function()
  in_terminal({ cell = 9.5 }, function(terminal)
    local windows = vim.fn.has("win32") == 1
    eq(terminal.cell(), windows and { w = 10, h = 20, scale = 1 } or { w = 9.5, h = 21, scale = 1.5 })
  end)
  in_terminal({}, function(terminal)
    eq(terminal.cell(), { w = 10, h = 20, scale = 1 })
  end)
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
local screen = "" -- what is painted without the kitty protocol
local longest = math.huge
local settled = vim.schedule

---Starts with a terminal of this kind.
local function use(kind, remote)
  viewer.setup({
    terminal = {
      detect = function(done)
        done(kind)
      end,
      remote = function()
        return remote == true
      end,
      cell = function()
        return { w = 10, h = 20, scale = 1 }
      end,
      request = function(keys)
        sent[#sent + 1] = keys
      end,
      send = function(text)
        screen = screen .. text
      end,
      longest = function()
        return longest
      end,
      settled = function(done)
        settled(done)
      end,
    },
  })
end
use("kitty")

local function count(action)
  return #vim.tbl_filter(function(keys)
    return keys.a == action
  end, sent)
end

local function text(buf)
  return table.concat(vim.api.nvim_buf_get_lines(buf or 0, 0, -1, false), "\n")
end

---Waits until the terminal got this many pictures.
local function drawn(times)
  vim.wait(10000, function()
    return count("T") >= times
  end, 10)
  eq(count("T"), times, "pictures sent, the window says: " .. vim.trim(text()))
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

local function own_files(kind)
  return vim.fn.readdir(files.own_dir(kind))
end

local function open(path)
  sent = {}
  -- fnameescape() leaves brackets alone on Windows, where they still stand for a pattern.
  vim.cmd.edit({ args = { path }, magic = { file = false, bar = false } })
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

case("files: without a folder in memory everything goes where leftovers are found", function()
  local run = vim.env.XDG_RUNTIME_DIR
  eq(vim.startswith(files.own_dir("run"), CACHE), false)
  vim.env.XDG_RUNTIME_DIR = nil
  local dir = files.own_dir("run")
  vim.env.XDG_RUNTIME_DIR = run
  eq(dir, files.own_dir("cache"))
end)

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
  eq({ own_files("cache"), own_files("run") }, { {}, {} }, "pixels removed")
  eq(read(path) == before, true, "file still there")
end)

viewer_case("viewer: a text can still be written to a name of a picture", function(dir)
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { "<svg/>" })
  vim.cmd("silent write ++ff=unix " .. dir .. "/a.ico")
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
  vim.uv.fs_symlink(dir .. "/old.png", vim.fs.joinpath(files.own_dir("cache"), (id + 1) .. "-link"))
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
  use("kitty", true)
  draw(dir .. "/a.png", "300x200", "red")
  open(dir .. "/a.png")
  drawn(1)
  use("kitty")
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
end)

viewer_case("viewer: a new color scheme leaves the picture where it is", function(dir)
  draw(dir .. "/a.png", "30x30", "red")
  open(dir .. "/a.png")
  drawn(1)
  local group = "ImageView" .. sent[1].i
  vim.cmd.colorscheme("habamax")
  eq(vim.api.nvim_get_hl(0, { name = group }).fg, sent[1].i)
  vim.wait(300)
  eq({ count("T"), count("d") }, { 1, 0 })
  vim.cmd.colorscheme("default")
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
  local function rows()
    return #vim.api.nvim_buf_get_extmarks(0, vim.api.nvim_create_namespace("image_view"), 0, -1, {})
  end
  select("a.png")
  drawn(1)
  eq(rows(), 2)
  select("b.png")
  drawn(2)
  eq(count("d"), 1, "hidden preview leaves the terminal")
  select("a.png")
  drawn(3)
  eq(rows(), 2, "back in its cells")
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
  use("none")
  draw(dir .. "/a.png", "30x30", "red")
  open(dir .. "/a.png")
  shows("This terminal cannot show pictures.")
  use("kitty")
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

viewer_case("gif: every frame looks as ImageMagick draws it", function(dir)
  -- Real files are compressed with longer codes and only hold what changes.
  local path = dir .. "/a.gif"
  vim
    .system({ "magick", "-delay", "5", "-size", "90x60", "plasma:", "plasma:", "plasma:", "-layers", "OptimizeFrame", path })
    :wait()
  vim.system({ "magick", path, "-coalesce", "-depth", "8", "rgba:" .. dir .. "/frames" }):wait()
  local picture = gif.open(read(path))
  local want = read(dir .. "/frames")
  for frame = 1, picture.frames do
    eq(picture:next(), 50)
    local size = picture.w * picture.h * 4
    eq(ffi.string(picture.canvas, size) == want:sub((frame - 1) * size + 1, frame * size), true, "frame " .. frame)
  end
  eq(picture.frames, 3)
end)

---Two frames of 20 ms.
local function blinking(path)
  write(
    path,
    gif_file(2, 1, {
      { x = 0, y = 0, w = 2, pixels = { 0, 0 }, ms = 20 },
      { x = 0, y = 0, w = 2, pixels = { 1, 1 }, ms = 20 },
    })
  )
end

---Whether pictures come in by themselves.
local function playing()
  vim.wait(50) -- One frame may be on its way.
  local before = count("T")
  vim.wait(300, function()
    return count("T") > before + 2
  end, 5)
  return count("T") > before
end

viewer_case("viewer: a GIF plays, pauses and rests while nobody sees it", function(dir)
  blinking(dir .. "/a.gif")
  open(dir .. "/a.gif")
  eq(playing(), true)
  title("GIF 2×1")
  title("Enter pause")
  press("<CR>")
  eq(playing(), false, "paused")
  title("Enter play")
  press("+")
  eq(playing(), false, "still paused after a zoom")
  press("<CR>")
  eq(playing(), true, "plays again")

  vim.o.hidden = true
  vim.cmd.enew()
  vim.wait(50)
  eq(playing(), false, "hidden")
  vim.cmd.buffer("#")
  eq(playing(), true, "back in the window")
  blinking(dir .. "/a.gif")
  vim.wait(700)
  eq(playing(), true, "written again")
  vim.cmd("bwipeout!")
  eq(playing(), false, "closed")
  eq(own_files("run"), {})
end)

viewer_case("viewer: a GIF stops with its window, also when no event tells", function(dir)
  blinking(dir .. "/a.gif")
  local buf = vim.api.nvim_create_buf(false, true)
  local function preview()
    return vim.api.nvim_open_win(buf, false, { relative = "editor", row = 1, col = 1, width = 20, height = 5 })
  end
  sent = {}
  local win = preview()
  viewer.preview(buf, dir .. "/a.gif")
  eq(playing(), true)
  vim.api.nvim_win_close(win, true)
  vim.wait(50)
  eq(playing(), false, "closed")
  win = preview()
  eq(playing(), true, "open again")
  vim.cmd(("noautocmd call nvim_win_close(%d, v:true)"):format(win))
  vim.wait(50)
  eq(playing(), false, "closed without an event")
end)

viewer_case("viewer: a GIF that cannot be decoded here is left to ImageMagick", function(dir)
  blinking(dir .. "/a.gif")
  use("kitty", true)
  open(dir .. "/a.gif")
  drawn(1)
  title("GIF 2×1")
  eq(sent[1].f, 100, "as PNG, since frames would fill a slow connection")
  use("kitty")
  eq(playing(), false)
end)

-- Sixel ----------------------------------------------------------------------------------------

---Waits for a picture on the screen and returns the cells at which its parts begin.
local function painted()
  vim.wait(10000, function()
    return screen:find("\027P", 1, true) ~= nil
  end, 10)
  vim.wait(50)
  local cells = {}
  for row, col in screen:gmatch("\027%[(%d+);(%d+)H\027P0;1;0q") do
    cells[#cells + 1] = row .. "," .. col
  end
  local text = screen
  screen = ""
  return cells, text
end

local function sixel_case(name, fn)
  viewer_case("sixel: " .. name, function(dir)
    use("sixel")
    vim.o.hidden = true
    screen = ""
    fn(dir)
    vim.cmd("silent! only | %bwipeout!")
    use("kitty")
  end)
end

sixel_case("a picture is painted in the middle of its window, and again when it was written over", function(dir)
  draw(dir .. "/a.png", "100x40", "red")
  open(dir .. "/a.png")
  -- 80 columns and 24 rows, of which title, status and command line take one each.
  local cells, text = painted()
  eq(cells, { "11,36" })
  eq(text:find('"1;1;100;40#0;2;100;0;0', 1, true) ~= nil, true, "size and color")
  eq(count("T"), 0, "no kitty graphics")
  vim.cmd.redraw({ bang = true })
  eq(painted(), { "11,36" })
end)

sixel_case("a popup is not painted over", function(dir)
  draw(dir .. "/a.png", "100x40", "red")
  open(dir .. "/a.png")
  painted()
  local function popup(row, zindex)
    local buf = vim.api.nvim_create_buf(false, true)
    -- stylua: ignore
    return vim.api.nvim_open_win(buf, false, {
      relative = "editor", row = row, col = 30, width = 20, height = 5, border = "single", zindex = zindex,
    })
  end
  local win = popup(9)
  vim.cmd.redraw({ bang = true })
  vim.wait(100)
  eq(screen, "")
  vim.api.nvim_win_close(win, true)
  eq(painted(), { "11,36" })
  popup(15)
  vim.cmd.redraw({ bang = true })
  eq(painted(), { "11,36" }, "a popup beside it does not matter")
end)

sixel_case("cells that no longer belong to the picture are cleared", function(dir)
  draw(dir .. "/a.png", "100x40", "red")
  open(dir .. "/a.png")
  painted()
  local mode, cleared = vim.cmd.mode, 0
  vim.cmd.mode = function()
    cleared = cleared + 1
    mode()
  end
  vim.cmd.vsplit()
  vim.api.nvim_exec_autocmds("WinResized", {})
  local cells = painted()
  table.sort(cells)
  eq({ #cells, cleared > 0 }, { 2, true }, "both windows show it")
  cleared = 0
  vim.cmd("only | enew")
  vim.wait(100)
  vim.cmd.mode = mode
  eq({ cleared > 0, screen }, { true, "" }, "another buffer took its place")
end)

sixel_case("a smaller picture in the same window is painted after the old one is erased", function(dir)
  draw(dir .. "/a.png", "100x40", "red")
  open(dir .. "/a.png")
  painted()
  draw(dir .. "/a.png", "30x20", "blue")
  local cells, text = painted()
  eq(cells, { "12,39" })
  eq(text:find("\027[11;36H\027[10X\027[12;36H\027[10X\027[12;39H\027P", 1, true) ~= nil, true, "blank cells first")
end)

sixel_case("a slightly smaller picture leaves no edge of the old one", function(dir)
  draw(dir .. "/a.png", "99x40", "red")
  open(dir .. "/a.png")
  painted()
  draw(dir .. "/a.png", "91x40", "blue")
  local _, text = painted()
  eq(text:find("\027[11;36H\027[10X\027[12;36H\027[10X\027[11;36H\027P", 1, true) ~= nil, true, "the same cells")
end)

sixel_case("a popup on the edge of the old picture stays", function(dir)
  draw(dir .. "/a.png", "100x40", "red")
  open(dir .. "/a.png")
  painted()
  local buf = vim.api.nvim_create_buf(false, true)
  -- Over the first of the 10 columns only.
  vim.api.nvim_open_win(buf, false, { relative = "editor", row = 9, col = 30, width = 6, height = 5 })
  draw(dir .. "/a.png", "30x20", "blue")
  local cells, text = painted()
  eq(cells, { "12,39" })
  eq(text:find("X", 1, true), nil, "blank cells would wipe it")
end)

sixel_case("no picture reaches the last row, which would scroll the screen", function(dir)
  vim.o.cmdheight, vim.o.laststatus = 0, 0
  draw(dir .. "/a.png", "300x1000", "red")
  open(dir .. "/a.png")
  local _, text = painted()
  vim.o.cmdheight, vim.o.laststatus = 1, 2
  -- 24 rows without the title and the last one.
  eq(text:match('"1;1;%d+;(%d+)'), tostring(22 * 20))
end)

---Starts a Neovim with a screen, where messages wait for a key.
---@param fn fun(run: (fun(code: string, ...: any): any), type: fun(keys: string))
local function with_screen(fn)
  local address = vim.fn.has("win32") == 1 and [[\\.\pipe\image-view-spec-]] .. vim.uv.hrtime() or vim.fn.tempname()
  local job = vim.fn.jobstart({ vim.v.progpath, "-u", "NONE", "-i", "NONE", "--listen", address }, {
    pty = true,
    width = 80,
    height = 24,
    env = { TERM = "xterm-256color" },
  })
  local channel
  vim.wait(10000, function()
    local ok, id = pcall(vim.fn.sockconnect, "pipe", address, { rpc = true })
    channel = ok and id > 0 and id or nil
    return channel ~= nil
  end, 20)
  local function run(code, ...)
    return vim.rpcrequest(channel, "nvim_exec_lua", code, { ... })
  end
  local ok, err = pcall(function()
    run("vim.opt.rtp:prepend(...)", vim.fs.normalize(vim.fn.fnamemodify(here .. "/..", ":p")))
    fn(run, function(keys)
      vim.rpcrequest(channel, "nvim_input", keys)
    end)
  end)
  pcall(vim.fn.chanclose, channel)
  vim.fn.jobstop(job)
  assert(ok, err)
end

---Opens a picture there.
---@param path string
---@param fn fun(pictures: (fun(): integer), type: fun(keys: string), run: fun(code: string)) pictures() counts those painted since the last call
local function on_screen(path, fn)
  with_screen(function(run, type)
    run(
      [[
        painted = 0
        local function always(value) return function() return value end end
        require("utils.image_view").setup({ terminal = {
          detect = function(done) done("sixel") end,
          remote = always(false),
          cell = always({ w = 10, h = 20, scale = 1 }),
          send = function(text) painted = painted + select(2, text:gsub("\027P", "")) end,
          longest = always(math.huge),
          settled = vim.schedule,
        } })
        vim.cmd.edit({ args = { ... }, magic = { file = false, bar = false } })
      ]],
      path
    )
    vim.wait(5000, function()
      return run("return painted") > 0
    end, 20)
    local function pictures()
      vim.wait(300)
      return run("local count = painted; painted = 0; return count")
    end
    pictures()
    fn(pictures, type, run)
  end)
end

sixel_case("messages and a long command stay readable, and the picture comes back", function(dir)
  draw(dir .. "/a.png", "300x1000", "red")
  on_screen(dir .. "/a.png", function(pictures, type, run)
    type(':echo "1\\n2\\n3"<CR>')
    eq({ pictures(), run("return vim.api.nvim_get_mode().mode") }, { 0, "r" })
    type("<CR>")
    eq(pictures(), 1, "after the messages")
    run('vim.schedule(function() vim.api.nvim_echo({ { "1\\n2\\n3" } }, true, {}) end)')
    eq({ pictures(), run("return vim.api.nvim_get_mode().mode") }, { 0, "r" })
    type("<CR>")
    eq(pictures(), 1, "after messages that no command made")
    type(':echo "1\\n2\\n3"<CR>')
    pictures()
    type(":")
    eq(pictures(), 0, "the messages are still there")
    type("ls")
    eq(pictures(), 0, "also while a command is typed")
    type("<Esc>")
    eq(pictures(), 1, "after a command over them")
    type(":set all<CR>")
    vim.wait(300) -- Neovim answers nothing at the end of a page.
    type("q")
    eq(pictures(), 1, "after a page of them")
    type(':call input("1\\n2\\n3")<CR>')
    eq({ pictures(), run("return vim.api.nvim_get_mode().mode") }, { 0, "c" })
    type("a<CR>")
    eq(pictures(), 1, "after a question")
    type(':call inputlist(["1", "2", "3"])<CR>')
    eq({ pictures(), run("return vim.api.nvim_get_mode().mode") }, { 0, "c" })
    type("1<CR>")
    eq(pictures(), 1, "after a choice")
    run('vim.keymap.set("n", ";", ":") vim.keymap.set("n", ":", ";")')
    type(';echo "1\\n2\\n3"<CR>')
    type(":")
    eq(pictures(), 1, "after a key that begins no command here")
    type(';echo "1\\n2\\n3"<CR>')
    type(";ls")
    eq(pictures(), 0, "while a command is typed with another key")
    type("<Esc>")
    eq(pictures(), 1)
    run('vim.keymap.del("n", ";") vim.keymap.del("n", ":")')
    local redraw = "vim.cmd.redraw({ bang = true })"
    type(":" .. ("x"):rep(100))
    run(redraw)
    eq(pictures(), 1, "a command of 2 rows covers the status line")
    type(("x"):rep(60))
    run(redraw)
    eq(pictures(), 0, "one of 3 rows covers the picture")
    type("<Esc>")
    eq(pictures(), 1, "after the command")
  end)
end)

sixel_case("a GIF rests under messages", function(dir)
  blinking(dir .. "/a.gif")
  on_screen(dir .. "/a.gif", function(pictures, type)
    type(':echo "1\\n2\\n3"<CR>')
    pictures()
    eq(pictures(), 0)
    type(":")
    eq(pictures(), 0)
    type("<Esc>")
    eq(pictures() > 2, true)
    type(':echo "1\\n2\\n3"<CR>')
    type("<CR>")
    type(":")
    pictures()
    eq(pictures() > 2, true, "while a command is typed after the messages are gone")
  end)
end)

sixel_case("a slow terminal gets the last frame, not all of them", function(dir)
  local hold
  blinking(dir .. "/a.gif")
  settled = function(done)
    hold = done
  end
  open(dir .. "/a.gif")
  eq(#painted(), 1)
  vim.wait(300)
  eq(screen, "", "waits")
  hold()
  eq(#painted(), 1)
  settled = vim.schedule
  hold()
end)

sixel_case("a picture that is too long for tmux is sent in strips of rows", function(dir)
  vim.system({ "magick", "-size", "600x400", "plasma:red-blue", dir .. "/a.png" }):wait()
  longest = 60000
  open(dir .. "/a.png")
  local cells, text = painted()
  longest = math.huge
  eq(#cells > 2, true, "strips: " .. #cells)
  local rows = 0
  for part, height in text:gmatch('(\027P0;1;0q"1;1;600;(%d+).-\027\\)') do
    eq(#part <= 60000, true)
    rows = rows + height / 20
  end
  eq(rows, 20)
end)

T.report()
