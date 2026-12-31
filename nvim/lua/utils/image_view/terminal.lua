-- What the terminal around Neovim can show, and the way to send it pictures.
local M = {}

-- Windows Terminal gives every cell this many Sixel pixels, whatever its font.
-- https://github.com/microsoft/terminal/blob/main/src/terminal/adapter/SixelParser.cpp
local WINDOWS_CELL = { w = 10, h = 20, scale = 1 }
local ATTRIBUTES = "\027[c"
-- The shape of the cursor. Any question would do whose answer comes after the pictures sent before, but
-- Neovim waits for an answer about the attributes when it quits, and would leave a second one to the shell.
local CURSOR = "\027P$q q\027\\"
local ANSWER_MS = 1000
-- Without any answer for this long none is waited for any more, from a terminal that did answer before.
local LOST_MS = 5000
-- Between two pictures without an answer. tmux answers in a way that Neovim may take for typed keys, see
-- utils/snacks_image.
local PAUSE_MS = 100
-- tmux drops a picture that is longer than its option input-buffer-size.
local TMUX_LONGEST = 1000000

---@alias ImageView.Kind "kitty"|"sixel"|"none"

---@class ImageView.Terminal
---@field detect fun(done: fun(kind: ImageView.Kind)) calls back once the terminal is known
---@field remote fun(): boolean the terminal cannot read files of this machine
---@field cell fun(): {w: number, h: number, scale: number} size of a cell in screen pixels
---@field request fun(keys: table) sends one kitty graphics command
---@field send fun(text: string)
---@field longest fun(): number bytes that one picture may take
---@field settled fun(done: fun()) calls back once the terminal has worked through what it was sent

---Loads snacks.nvim with the first picture.
local function snacks()
  return require("snacks").image.terminal
end

---@param text string
function M.send(text)
  vim.api.nvim_ui_send(text)
end

---Asks for the terminal's features.
---@param done fun(features?: string) numbers between semicolons, nil without an answer
local function ask(done)
  local timer, id = assert(vim.uv.new_timer()), nil
  local finish = vim.schedule_wrap(function(features)
    if not timer:is_closing() then
      timer:close()
      vim.api.nvim_del_autocmd(id)
      done(features)
    end
  end)
  id = vim.api.nvim_create_autocmd("TermResponse", {
    callback = function(args)
      local features = args.data.sequence:match("^\027%[%?([%d;]+)c$")
      if features then
        finish(features)
      end
    end,
  })
  timer:start(ANSWER_MS, 0, function()
    finish()
  end)
  M.send(ATTRIBUTES)
end

---tmux passes Sixel on if both it and the terminal around it know it.
---@return boolean
local function tmux_draws_sixel()
  local format = "#{sixel_support} #{client_termfeatures}"
  local reply = vim.system({ "tmux", "display-message", "-p", format }, { text = true }):wait(ANSWER_MS)
  return reply.code == 0 and reply.stdout:find("^1 .*sixel") ~= nil
end

local kind ---@type ImageView.Kind?
local waiting ---@type fun(kind: ImageView.Kind)[]?

---@param result ImageView.Kind
local function found(result)
  local callbacks = waiting or {}
  kind, waiting = result, nil
  for _, done in ipairs(callbacks) do
    done(result)
  end
end

function M.detect(done)
  if kind then
    return done(kind)
  elseif waiting then
    waiting[#waiting + 1] = done
    return
  end
  waiting = { done }
  local function has_cells_for_pictures()
    return snacks().env().placeholders == true
  end
  if vim.env.TMUX then
    return snacks().detect(function()
      found(has_cells_for_pictures() and "kitty" or tmux_draws_sixel() and "sixel" or "none")
    end)
  end
  -- snacks.nvim asks for the name first. A terminal that does not tell it, such as Windows Terminal,
  -- is known by its answer to the second question.
  snacks().detect(function() end)
  ask(function(features)
    local sixel = (";%s;"):format(features or ""):find(";4;", 1, true)
    found(has_cells_for_pictures() and "kitty" or sixel and "sixel" or "none")
  end)
end

function M.remote()
  return snacks().env().remote == true
end

function M.cell()
  local size = snacks().size()
  -- Windows, and a connection from there, cannot tell the size.
  if vim.fn.has("win32") == 1 or size.cell_width == 0 then
    return WINDOWS_CELL
  end
  return { w = size.cell_width, h = size.cell_height, scale = size.scale }
end

function M.request(keys)
  snacks().request(keys)
end

local answers ---@type boolean? whether the terminal has ever answered, nil while it may still do so
local owed = 0 -- answers that are still to come
local waiting_for ---@type {done: fun(), at_most: fun(ms: integer)}? the picture sent last

local function listen()
  vim.api.nvim_create_autocmd("TermResponse", {
    group = vim.api.nvim_create_augroup("ImageViewTerminal", { clear = true }),
    callback = function(args)
      -- Neovim asks for the colors in the same way, and "m" ends that answer.
      if args.data.sequence:find("^\027P[01]%$r[^m]*$") then
        answers, owed = true, math.max(owed - 1, 0)
        if waiting_for and owed == 0 then
          vim.schedule(waiting_for.done)
        elseif waiting_for then
          waiting_for.at_most(LOST_MS)
        end
      end
    end,
  })
end

function M.settled(done)
  if vim.env.TMUX then
    return vim.defer_fn(done, PAUSE_MS)
  elseif answers == nil then
    listen()
  end
  local timer = assert(vim.uv.new_timer())
  local function finish()
    if not timer:is_closing() then
      timer:close()
      waiting_for = nil
      done()
    end
  end
  local function at_most(ms)
    timer:start(
      ms,
      0,
      vim.schedule_wrap(function()
        if answers == nil then
          answers = false
        elseif ms == LOST_MS then
          owed = 0
        end
        finish()
      end)
    )
  end
  owed, waiting_for = owed + 1, { done = finish, at_most = at_most }
  -- The first picture may take longer than that, and then its answer still comes.
  at_most(answers == nil and ANSWER_MS or answers and LOST_MS or PAUSE_MS)
  M.send(CURSOR)
end

function M.longest()
  return vim.env.TMUX and TMUX_LONGEST or math.huge
end

return M
