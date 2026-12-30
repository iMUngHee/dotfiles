-- Headless checks for the @path references of utils/file_ref and <leader>l / <leader>L.
--   nvim --headless -u NONE --cmd "set rtp^=nvim" -l nvim/tests/file_ref_spec.lua
-- Run from the repository root. Prints ALL PASS and exits 0, or lists failures.

local here = vim.fn.fnamemodify(debug.getinfo(1, "S").source:sub(2), ":p:h")
-- Absolute, so tests that :cd elsewhere still resolve the modules.
vim.opt.rtp:prepend(vim.fs.normalize(vim.fn.fnamemodify(here .. "/..", ":p")))

local results = { pass = 0, fail = {} }

local function case(name, fn)
  local ok, err = xpcall(fn, debug.traceback)
  if ok then
    results.pass = results.pass + 1
    print("ok " .. name)
  else
    table.insert(results.fail, name .. "\n" .. tostring(err))
  end
end

local function eq(got, want, what)
  if not vim.deep_equal(got, want) then
    error(string.format("%s\n  want: %s\n  got:  %s", what or "mismatch", vim.inspect(want), vim.inspect(got)), 2)
  end
end

local function tmpdir()
  local d = vim.fn.tempname()
  vim.fn.mkdir(d, "p")
  return vim.fs.normalize(vim.fn.resolve(d))
end

local function write(path, data)
  local f = assert(io.open(path, "wb"))
  f:write(data)
  f:close()
end

-- In-memory clipboard so tests never touch the real one.
local clip = {}
vim.g.clipboard = {
  name = "spec",
  copy = {
    ["+"] = function(lines)
      clip["+"] = lines
    end,
    ["*"] = function(lines)
      clip["*"] = lines
    end,
  },
  paste = {
    ["+"] = function()
      return clip["+"] or {}
    end,
    ["*"] = function()
      return clip["*"] or {}
    end,
  },
}

local function git_repo()
  local root = tmpdir()
  vim.system({ "git", "init", "-q", root }):wait()
  vim.fn.mkdir(root .. "/sub", "p")
  write(root .. "/sub/a.lua", "one\ntwo\nthree\nfour\n")
  return root
end

case("file_ref: <leader>l / <leader>L copy the path and the selected lines", function()
  require("common.mappings")
  local root = git_repo()
  local outside = tmpdir() .. "/o.lua"
  write(outside, "x\ny\n")
  vim.uv.fs_symlink(root .. "/sub/a.lua", root .. "/link.lua")
  vim.cmd.cd(root)
  local function run(file, keys)
    vim.cmd.edit(vim.fn.fnameescape(file))
    vim.api.nvim_win_set_cursor(0, { 2, 0 })
    vim.api.nvim_feedkeys(vim.keycode(keys), "mx", false)
    return vim.fn.getreg("+")
  end
  local home = vim.fn.fnamemodify(root, ":~"):gsub("\\", "/")
  eq(run(root .. "/sub/a.lua", "<Space>l"), "@sub/a.lua", "project, normal")
  eq(run(root .. "/sub/a.lua", "Vj<Space>l"), "@sub/a.lua#L2-3", "project, visual range")
  eq(run(root .. "/sub/a.lua", "V<Space>l"), "@sub/a.lua#L2", "project, visual line")
  eq(run(root .. "/sub/a.lua", "<Space>L"), "@" .. home .. "/sub/a.lua", "home, normal")
  eq(run(root .. "/sub/a.lua", "Vj<Space>L"), "@" .. home .. "/sub/a.lua#L2-3", "home, visual")
  eq(run(root .. "/link.lua", "<Space>l"), "@sub/a.lua", "symlink resolves into repo")
  eq(
    run(outside, "<Space>l"),
    "@" .. vim.fn.fnamemodify(outside, ":."):gsub("\\", "/"),
    "outside repo falls back to cwd-relative"
  )
  vim.cmd("silent! %bwipeout!")
end)

case("file_ref: relative() refuses paths outside the root, including sibling prefixes", function()
  local fr = require("utils.file_ref")
  local root = git_repo()
  vim.fn.mkdir(root .. "x", "p")
  write(root .. "x/f.lua", "")
  vim.uv.fs_symlink(root .. "/sub/a.lua", root .. "/link.lua")
  eq(fr.relative(root, root .. "/sub/a.lua"), "sub/a.lua", "inside")
  eq(fr.relative(root .. "/", root .. "/sub/a.lua"), "sub/a.lua", "trailing slash root")
  eq(fr.relative(root, root .. "/link.lua"), "sub/a.lua", "symlink resolved")
  eq(fr.relative(root, root .. "x/f.lua"), nil, "sibling with shared prefix")
  eq(fr.relative(root, "/etc/hosts"), nil, "outside")
  local outside = tmpdir() .. "/outside.lua"
  write(outside, "")
  assert(vim.uv.fs_symlink(outside, root .. "/escape.lua"))
  eq(fr.relative(root, root .. "/escape.lua"), nil, "symlink outside the repository")
  if vim.fn.has("win32") == 1 then
    eq(fr.relative(root:upper(), root .. "/sub/a.lua"), "sub/a.lua", "Windows root casing")
    eq(fr.relative(root, (root .. "/sub/a.lua"):gsub("/", "\\")), "sub/a.lua", "Windows native separators")
  end
end)

if #results.fail == 0 then
  print(string.format("ALL PASS (%d)", results.pass))
  os.exit(0)
end
for _, f in ipairs(results.fail) do
  print("FAIL " .. f)
end
print(string.format("%d passed, %d failed", results.pass, #results.fail))
os.exit(1)
