local M = {}

local markers = {
  ".git",
  "Cargo.toml",
  "Makefile",
  ".project_root",
  "pyproject.toml",
  ".stylua.toml",
  "go.mod",
}

local function holds(dir, names)
  for _, name in ipairs(names) do
    local stat = vim.uv.fs_stat(dir .. "/" .. name)
    if stat and (name ~= ".git" or stat.type ~= "directory" or vim.uv.fs_stat(dir .. "/.git/HEAD")) then
      return true
    end
  end
  return false
end

---Nearest folder above a buffer's file that holds any of `names` (default: the
---project markers). A buffer without a file on disk counts as the cwd. An empty
---.git folder is no repository: a sandbox leaves one behind in /tmp, and every
---file below would share that root.
---@param buf? integer
---@param names? string[]
---@return string?
function M.find(buf, names)
  local path = vim.api.nvim_buf_get_name(buf or 0)
  if path == "" or path:find("^%a[%w+.-]*://") then
    path = vim.fn.getcwd()
  end
  local dir = vim.fn.isdirectory(path) == 1 and path or vim.fs.dirname(path)
  dir = vim.fs.normalize(vim.fn.fnamemodify(dir, ":p"), { expand_env = false })
  while not holds(dir, names or markers) do
    local parent = vim.fs.dirname(dir)
    if parent == dir then
      return nil
    end
    dir = parent
  end
  return dir
end

---Project root of the current buffer, else the cwd.
function M.get()
  return M.find() or vim.uv.cwd()
end

return M
