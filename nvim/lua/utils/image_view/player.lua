-- Shows the frames of a GIF at their time.
local M = {}

---@class ImageView.Player
---@field gif ImageView.Gif
---@field playing boolean
---@field private delay number ms that the present frame is shown
---@field private show fun()
---@field private timer uv.uv_timer_t
local Player = {}
Player.__index = Player

---@param gif ImageView.Gif
---@param show fun() draws the canvas
---@return ImageView.Player
function M.new(gif, show)
  local timer = assert(vim.uv.new_timer())
  return setmetatable({ gif = gif, show = show, playing = false, timer = timer, delay = gif:next() }, Player)
end

function Player:play()
  if not self.playing and self.gif.frames > 1 then
    self.playing = true
    self:wait(self.delay)
  end
end

function Player:pause()
  self.playing = false
  self.timer:stop()
end

---@private
---@param ms number
function Player:wait(ms)
  self.timer:start(
    math.ceil(ms),
    0,
    vim.schedule_wrap(function()
      if not self.playing then
        return
      end
      local start = vim.uv.hrtime()
      self.delay = self.gif:next()
      self.show()
      local spent = (vim.uv.hrtime() - start) / 1e6
      if self.playing then
        -- Large frames play slower, so that at least half of the time is left for the editor.
        self:wait(math.max(self.delay - spent, spent, 1))
      end
    end)
  )
end

function Player:close()
  self:pause()
  self.timer:close()
end

return M
