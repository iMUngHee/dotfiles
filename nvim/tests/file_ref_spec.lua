-- Headless checks for the @path references of utils/file_ref and <leader>l / <leader>L.
--   nvim --headless -u NONE --cmd "set rtp^=nvim" -l nvim/tests/file_ref_spec.lua
-- Run from the repository root. Prints ALL PASS and exits 0, or lists failures.

local here = vim.fn.fnamemodify(debug.getinfo(1, "S").source:sub(2), ":p:h")
local T = dofile(here .. "/harness.lua")
local case, eq, tmpdir, write = T.case, T.eq, T.tmpdir, T.write
-- Absolute, so tests that :cd elsewhere still resolve the modules.
vim.opt.rtp:prepend(vim.fs.normalize(vim.fn.fnamemodify(here .. "/..", ":p")))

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

case("root: an empty .git folder is no repository, a .git file is", function()
  local fr, root = require("utils.file_ref"), require("utils.root")
  local repo, plain = git_repo(), tmpdir()
  vim.fn.mkdir(repo .. "/sub/.git", "p")
  vim.fn.mkdir(plain .. "/.git", "p")
  vim.fn.mkdir(plain .. "/linked", "p")
  write(plain .. "/linked/.git", "gitdir: elsewhere\n")
  write(plain .. "/linked/b.lua", "")
  write(plain .. "/c.lua", "")
  vim.cmd.cd(repo)
  local function roots(file)
    vim.cmd.edit(vim.fn.fnameescape(file))
    return { fr.root(), vim.fs.normalize(root.get()) }
  end
  eq(roots(repo .. "/sub/a.lua"), { repo, repo }, "the repository above the empty folder")
  eq(roots(plain .. "/linked/b.lua"), { plain .. "/linked", plain .. "/linked" }, "linked worktree")
  eq(roots(plain .. "/c.lua"), { repo, repo }, "nothing above: the cwd")
  write(repo .. "/sub/Makefile", "")
  vim.cmd.edit(repo .. "/sub/a.lua")
  eq(vim.fs.normalize(root.get()), repo .. "/sub", "the nearest marker wins, whichever it is")
  os.remove(repo .. "/sub/Makefile")
  vim.cmd.cd(repo .. "/sub")
  vim.cmd.enew()
  eq(vim.fs.normalize(root.get()), repo, "unnamed buffer: the repository of the cwd")
  vim.api.nvim_buf_set_name(0, "oil:///elsewhere/")
  eq(vim.fs.normalize(root.get()), repo, "a buffer with no file on disk: the repository of the cwd")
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

T.report()
