-- Keeps what a token or key file contains out of the undo, swap, backup and ShaDa files and
-- out of the system clipboard. Copy on purpose with "+y. Other buffers keep their settings.
local M = {}

local NAMES = {
  [".env"] = true,
  [".envrc"] = true,
  [".netrc"] = true,
  ["_netrc"] = true,
  [".npmrc"] = true,
  [".pypirc"] = true,
  [".pgpass"] = true,
  ["auth.json"] = true,
}
local SSH_KEYS = { "^id_rsa", "^id_dsa", "^id_ecdsa", "^id_ed25519" }
local TEMPLATES = { example = true, sample = true, template = true }
local EXTENSIONS = { env = true, key = true, pem = true, token = true, secret = true, password = true }
-- "tokens.json" is usually a design token file, so the plural counts only as plain text.
local WORDS = { "token", "secrets?", "passwords?", "credentials?", "api[_-]?keys?" }
local DATA = { json = true, yaml = true, yml = true, toml = true, ini = true, conf = true }

---Whether a file with this name holds tokens or keys.
---@param path string
---@return boolean
function M.matches(path)
  local name = path:gsub("\\", "/"):match("[^/]*$"):lower()
  local stem, ext = name:match("^(.+)%.([^.]+)$")
  if TEMPLATES[ext] then
    return false
  end
  if NAMES[name] or EXTENSIONS[ext] or name:find("^%.env%.") then
    return true
  end
  for _, key in ipairs(SSH_KEYS) do
    if not ext and name:find(key) then
      return true
    end
  end
  local plain = ext == nil or ext == "txt"
  if not plain and not DATA[ext] then
    return false
  end
  local words = " " .. (stem or name)
  for _, word in ipairs(WORDS) do
    if words:find("[^%w]" .. word .. "$") then
      return true
    end
  end
  return plain and words:find("[^%w]tokens$") ~= nil
end

---The 'clipboard' value to put back on leaving a covered buffer, nil outside one.
local clipboard

local function clipboard_off()
  if not clipboard then
    clipboard = vim.o.clipboard
    vim.o.clipboard = ""
  end
end

local function clipboard_back()
  if clipboard then
    vim.o.clipboard = clipboard
    clipboard = nil
  end
end

local group = vim.api.nvim_create_augroup("NoTrace", { clear = true })

-- BufWritePre covers a buffer that gets such a name only when it is saved.
vim.api.nvim_create_autocmd({ "BufReadPre", "BufNewFile", "BufFilePost", "BufWritePre" }, {
  group = group,
  callback = function(args)
    if not M.matches(args.match) then
      return
    end
    local buf = args.buf
    vim.bo[buf].undofile = false
    vim.bo[buf].swapfile = false
    -- "?" matches any character. An escape would not do: Windows reads "\[" as a separator.
    vim.opt.backupskip:append((vim.fs.normalize(args.match, { expand_env = false }):gsub("[*?%[%]{}\\,]", "?")))
    -- Registers and histories belong to the whole session, so none of it is saved. What
    -- earlier sessions saved stays.
    vim.o.shadafile = "NONE"
    if vim.api.nvim_get_current_buf() == buf then
      clipboard_off()
    end
    if vim.b[buf].no_trace then
      return
    end
    vim.b[buf].no_trace = true
    vim.api.nvim_create_autocmd("BufEnter", { group = group, buffer = buf, callback = clipboard_off })
    vim.api.nvim_create_autocmd("BufLeave", { group = group, buffer = buf, callback = clipboard_back })
    vim.schedule(function()
      vim.notify("Token file: no undo, swap, backup, ShaDa or clipboard copy. Copy with \"+y.")
    end)
  end,
})

return M
