-- Pictures between the lines of a Markdown file, drawn by snacks.nvim. Corrects four things there:
--   * In tmux with `extended-keys always` the answer to its question for the terminal arrives as typed
--     keys, which edit the document (https://github.com/folke/snacks.nvim/issues/2332, declined).
--   * It never converts a file again once a result is cached, so a changed SVG or JPEG keeps its
--     old look, also after a restart (https://github.com/folke/snacks.nvim/issues/2949, declined).
--   * A picture that waits for its place is lost when Neovim clears the screen meanwhile.
--   * Closing one of two places of a picture removes the other
--     (https://github.com/folke/snacks.nvim/issues/2996).
local M = {}

-- snacks.nvim counts the places it makes itself up from 11.
local HOLD = 1

---Lets tmux name the terminal instead.
---@param terminal table snacks.image.terminal
local function ask_tmux(terminal)
  if not vim.env.TMUX then
    return
  end
  local reply = vim.system({ "tmux", "display-message", "-p", "#{client_termname}" }, { text = true }):wait(1000)
  if reply.code == 0 then
    terminal._terminal = { terminal = vim.trim(reply.stdout):gsub("^xterm%-", ""), version = "" }
    terminal.transform = function(data)
      return "\027Ptmux;" .. data:gsub("\027", "\027\027") .. "\027\\"
    end
  end
end

---When the file last changed. The change time also moves when an older file takes its place.
---@param path string
---@return integer? nanoseconds
local function changed(path)
  local stat = vim.uv.fs_stat(path)
  return stat and stat.ctime.sec * 1000000000 + stat.ctime.nsec
end

---@type table<string, integer?> change time of each source when it was last converted
local sources = {}

---Deletes the results of a conversion that are older than their source.
---@param job {src: string, steps: {file: string, done: boolean}[]} a snacks.image.Convert
---@return boolean outdated
function M.drop_outdated(job)
  local source = changed(job.src)
  sources[job.src] = source
  local outdated = false
  for _, step in ipairs(source and job.steps or {}) do
    local result = step.file ~= job.src and changed(step.file)
    if result and result < source then
      vim.fs.rm(step.file, { force = true })
      step.done = false
      outdated = true
    end
  end
  return outdated
end

---@param Image table class of snacks.image.image
---@param terminal table snacks.image.terminal
function M.keep_pictures(Image, terminal)
  local request = terminal.request
  local held = {} ---@type table<integer, boolean?>

  local send = Image.send
  function Image:send()
    send(self)
    held[self.id] = true
    request({ a = "p", U = 1, C = 1, i = self.id, p = HOLD, c = 1, r = 1 })
  end

  -- With two places to choose from, the terminal may draw the picture at the size of this one.
  terminal.request = function(keys)
    request(keys)
    if keys.a == "p" and held[keys.i] then
      held[keys.i] = nil
      request({ a = "d", d = "i", i = keys.i, p = HOLD })
    end
  end

  function Image:del(place)
    for _, id in ipairs(place and { place } or vim.tbl_keys(self.placements)) do
      if self.placements[id] then
        self.placements[id] = nil
        request({ a = "d", d = "i", i = self.id, p = id })
      end
    end
    if not next(self.placements) then
      request({ a = "d", d = "I", i = self.id })
      self.sent = false
    end
  end
end

---Draws the pictures of every open document again when one of their files has changed.
local function refresh()
  local stale = false
  for path, time in pairs(sources) do
    if changed(path) ~= time then
      stale, sources[path] = true, nil
    end
  end
  for _, buf in ipairs(stale and vim.api.nvim_list_bufs() or {}) do
    local group = "snacks.image.inline." .. buf
    -- Missing in a terminal that has no text cells for pictures.
    if vim.fn.exists("#" .. group) == 1 then
      Snacks.image.placement.clean(buf)
      vim.api.nvim_exec_autocmds("BufWinEnter", { group = group, buffer = buf })
    end
  end
end

---Only pictures on this machine: opening a document must not tell a server about it.
---@param _ string document
---@param src string
---@return string? path that does not exist, or nil to look the file up
function M.resolve(_, src)
  if src:find("^%a[%w+.-]+://") and not src:find("^file://") then
    return "/remote-picture"
  end
end

---@param opts table options of snacks.nvim
function M.setup(opts)
  require("snacks").setup(opts)
  local image = Snacks.image
  ask_tmux(image.terminal)

  local convert = image.convert.convert
  image.convert.convert = function(...)
    local job = convert(...)
    if M.drop_outdated(job) then
      image.image.clear()
    end
    return job
  end
  M.keep_pictures(image.image, image.terminal)

  -- snacks.nvim would also draw below the imports of a stylesheet or a component.
  image.langs = function()
    return { "markdown" }
  end
  image.setup()

  vim.api.nvim_create_autocmd({ "FocusGained", "BufEnter", "BufWritePost" }, {
    group = vim.api.nvim_create_augroup("SnacksImage", { clear = true }),
    callback = vim.schedule_wrap(refresh),
  })
end

return M
