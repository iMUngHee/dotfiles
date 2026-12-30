-- Headless checks for common/no_trace. Every value here is made up.
--   nvim --headless -u NONE --cmd "set rtp^=nvim" -l nvim/tests/no_trace_spec.lua
-- Run from the repository root. Prints ALL PASS and exits 0, or lists failures.

local here = vim.fn.fnamemodify(debug.getinfo(1, "S").source:sub(2), ":p:h")
local T = dofile(here .. "/harness.lua")
local case, eq, tmpdir, write = T.case, T.eq, T.tmpdir, T.write
local NVIM_DIR = vim.fs.normalize(vim.fn.fnamemodify(here .. "/..", ":p"))
vim.opt.rtp:prepend(NVIM_DIR)

case("names: files that hold tokens or keys, and lookalikes that do not", function()
  local matches = require("common.no_trace").matches
  for _, path in ipairs({
    "/r/token",
    "/r/github_token.txt",
    "/r/tokens.txt",
    "/r/client-secret.json",
    "/r/secrets.yaml",
    "/r/API_KEY",
    "/r/api-key.txt",
    "/r/db.password",
    "/r/server.key",
    "/r/server.pem",
    "/r/.env",
    "/r/.env.local",
    "/r/prod.env",
    "/r/.envrc",
    "/h/.netrc",
    "/h/.npmrc",
    "/h/.aws/credentials",
    "/h/.ssh/id_ed25519",
    "/h/.ssh/id_ed25519_sk",
    "/h/.ssh/id_rsa_work",
    "/h/.vault-token",
    "/h/.secrets",
    "/h/.api_key",
    "/h/.git-credentials",
    "/h/.pgpass",
    "/h/.codex/auth.json",
    "/r/credentials.json",
    "C:\\r\\token.txt",
  }) do
    eq(matches(path), true, path)
  end
  for _, path in ipairs({
    "",
    "/r/.env.example",
    "/r/environment.ts",
    "/h/.ssh/id_ed25519.pub",
    "/h/.ssh/config",
    "/r/id_map",
    "/r/secrets.yaml.template",
    "/r/config.json",
    "/r/tokens.json",
    "/r/design-tokens.json",
    "/r/tokens.css",
    "/r/token.go",
    "/r/tokenizer.txt",
    "/r/monkey",
    "/r/secrets.md",
    "/token/readme.txt",
  }) do
    eq(matches(path), false, path)
  end
end)

-- A separate Neovim with this config's options, its own state folder and a clipboard that is a
-- file, so nothing touches the real ones.
local INIT = [[
vim.opt.rtp:prepend(%q)
local clip = %q
local function copy(lines) vim.fn.writefile(vim.tbl_filter(function(l) return l ~= "" end, lines), clip, "a") end
local function paste() return vim.fn.filereadable(clip) == 1 and vim.fn.readfile(clip) or {} end
vim.g.clipboard = { name = "spec", copy = { ["+"] = copy, ["*"] = copy }, paste = { ["+"] = paste, ["*"] = paste } }
require("common.options")
require("common.no_trace")
]]

local function session()
  local root = tmpdir()
  local s = { root = root, state = root .. "/state", clip = root .. "/state/clipboard" }
  vim.fn.mkdir(s.state, "p")
  write(root .. "/init.lua", INIT:format(NVIM_DIR, s.clip))

  ---Open `file`, run the commands one at a time as if typed, and leave.
  function s.run(file, ...)
    local job = vim.fn.jobstart({ vim.v.progpath, "--embed", "--headless", "-u", root .. "/init.lua", file }, {
      rpc = true,
      cwd = root,
      env = { XDG_STATE_HOME = s.state, XDG_DATA_HOME = root .. "/data", XDG_CACHE_HOME = root .. "/cache" },
    })
    for _, command in ipairs({ ... }) do
      vim.rpcrequest(job, "nvim_command", command)
    end
    vim.rpcnotify(job, "nvim_command", "qa!")
    eq(vim.fn.jobwait({ job }, 20000), { 0 }, "exit code")
  end

  ---The kinds of file under the state folder that contain `value`.
  function s.holding(value)
    local found = {}
    for name, kind in vim.fs.dir(s.state, { depth = 10 }) do
      if kind == "file" then
        local f = assert(io.open(s.state .. "/" .. name, "rb"))
        if f:read("*a"):find(value, 1, true) then
          table.insert(found, (name:gsub("^nvim[^/]*/", ""):gsub("/.*", "")))
        end
        f:close()
      end
    end
    table.sort(found)
    return found
  end

  return s
end

-- Copy, delete, search, replace and save, and note the swap file before leaving.
local EDIT = {
  "normal! yy",
  "normal! ofakeNEW9",
  "normal! yy",
  "1delete",
  "call histadd('/', 'fakeNEW9')",
  "call histadd(':', 's/fakeOLD7/fakeNEW9/')",
  "write",
  "call writefile([swapname('%')], $XDG_STATE_HOME .. '/swapname')",
}

case("an ordinary file still reaches the clipboard, undo, swap and ShaDa", function()
  local s = session()
  write(s.root .. "/notes.txt", "fakeOLD7\n")
  s.run(s.root .. "/notes.txt", unpack(EDIT))
  eq(vim.fn.readfile(s.root .. "/notes.txt"), { "fakeNEW9" }, "saved")
  eq(s.holding("fakeNEW9"), { "clipboard", "shada" }, "new value")
  eq(s.holding("fakeOLD7"), { "clipboard", "shada", "undo" }, "old value")
  eq(vim.fn.readfile(s.state .. "/swapname")[1] ~= "", true, "swap file in use")
end)

case("a token file is saved and leaves its values nowhere else", function()
  local s = session()
  write(s.root .. "/token.txt", "fakeOLD7\n")
  s.run(s.root .. "/token.txt", unpack(EDIT))
  eq(vim.fn.readfile(s.root .. "/token.txt"), { "fakeNEW9" }, "saved")
  eq(s.holding("fakeNEW9"), {}, "new value")
  eq(s.holding("fakeOLD7"), {}, "old value")
  eq(vim.fn.readfile(s.state .. "/swapname"), { "" }, "no swap file")
end)

case("a new buffer saved under such a name is covered from then on", function()
  local s = session()
  s.run("scratch", "enew", "normal! ifakeNEW9", "preserve", "write " .. s.root .. "/api-key", "normal! yy")
  eq(vim.fn.readfile(s.root .. "/api-key"), { "fakeNEW9" }, "saved")
  eq(s.holding("fakeNEW9"), {}, "new value")
end)

case("no backup is made of a token file, even beside it", function()
  local s = session()
  local dir = s.root .. "/a,b [1] $HOME"
  vim.fn.mkdir(dir)
  -- 'backup' keeps the copy that 'writebackup' deletes after the save.
  local keep = "set backupskip= backup backupdir=."
  for _, name in ipairs({ "/token.txt", "/notes.txt" }) do
    write(dir .. name, "fakeOLD7\n")
    -- On Windows ":edit" expands "$HOME" even after fnameescape().
    s.run("scratch", keep, ("execute 'buffer' bufadd('%s')"):format(dir .. name), "normal! Ax", "write")
    eq(vim.fn.readfile(dir .. name), { "fakeOLD7x" }, "saved" .. name)
  end
  eq(vim.fn.filereadable(dir .. "/token.txt~"), 0, "token file")
  eq(vim.fn.filereadable(dir .. "/notes.txt~"), 1, "ordinary file")
end)

case("other buffers of the same session keep the clipboard and undo", function()
  local s = session()
  write(s.root .. "/token.txt", "fakeOLD7\n")
  write(s.root .. "/notes.txt", "plain5\n")
  s.run(
    s.root .. "/token.txt",
    "normal! yy",
    "edit " .. s.root .. "/notes.txt",
    "normal! yy",
    "normal! Ax",
    "write",
    "edit " .. s.root .. "/token.txt",
    "normal! yy",
    "split " .. s.root .. "/notes.txt",
    "wincmd w",
    "normal! yy"
  )
  eq(vim.fn.readfile(s.clip), { "plain5" }, "only the ordinary line was copied")
  eq(s.holding("plain5"), { "clipboard", "undo" }, "undo of the ordinary file")
  eq(s.holding("fakeOLD7"), {}, "token")
end)

case("an explicit copy to the clipboard still works", function()
  local s = session()
  write(s.root .. "/token.txt", "fakeOLD7\n")
  s.run(s.root .. "/token.txt", 'normal! "+yy')
  eq(vim.fn.readfile(s.clip), { "fakeOLD7" }, "asked for by name")
end)

T.report()
