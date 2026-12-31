-- Picture viewer: opens an image file as the picture, with zoom, panning and the other pictures
-- of its folder. An SVG opens as text; `image://<path>` or toggle_beside() shows its picture.
local files = require("utils.image_view.files")
local view = require("utils.image_view.view")

local M = {}

local PAINTERS = { kitty = "utils.image_view.kitty_painter", sixel = "utils.image_view.sixel_painter" }

local terminal ---@type ImageView.Terminal
local painter ---@type ImageView.Painter?
---@type table<integer, ImageView.View>
local views = {}
local group = vim.api.nvim_create_augroup("ImageView", { clear = true })

---The block cursor would sit on the picture.
local function sync_cursor()
  local hidden = "n-v:block-ImageViewCursor"
  local current = vim.o.guicursor
  local without = current:gsub(",?" .. vim.pesc(hidden), "")
  local wanted = without
  if views[vim.api.nvim_get_current_buf()] then
    wanted = without == "" and hidden or without .. "," .. hidden
  end
  if wanted ~= current then
    vim.o.guicursor = wanted
  end
end

---@param buf integer
local function close(buf)
  if views[buf] then
    views[buf]:close()
    views[buf] = nil
  end
end

---Turns a buffer into the picture of `path`.
---@param buf integer
---@param path string
---@param bare? boolean
local function attach(buf, path, bare)
  close(buf)
  vim.bo[buf].undolevels = -1
  vim.bo[buf].swapfile = false
  vim.bo[buf].modifiable = false
  vim.bo[buf].filetype = "image"
  vim.diagnostic.enable(false, { bufnr = buf })
  local new = view.new({ buf = buf, path = path, bare = bare, terminal = terminal })
  views[buf] = new
  if not bare then
    -- The buffer holds blank lines, which must not replace the picture.
    vim.api.nvim_clear_autocmds({ group = group, event = "BufWriteCmd", buf = buf })
    vim.api.nvim_create_autocmd("BufWriteCmd", {
      group = group,
      buf = buf,
      callback = function()
        vim.notify("A picture cannot be saved from here", vim.log.levels.WARN)
      end,
    })
  end
  sync_cursor()
  terminal.detect(function(kind)
    if new.closed or not vim.api.nvim_buf_is_valid(buf) then
      return
    elseif not PAINTERS[kind] then
      return new:message("This terminal cannot show pictures. Ghostty, kitty, Windows Terminal and foot can.")
    end
    painter = painter or require(PAINTERS[kind]).new(terminal)
    new:open(painter)
  end)
end

M.is_picture = files.is_picture

---Shows a picture in the preview buffer of a file finder.
---@param buf integer
---@param path string
function M.preview(buf, path)
  path = files.absolute(path)
  if views[buf] and views[buf].path == path then
    return views[buf]:refresh()
  end
  attach(buf, path, true)
end

---Shows or hides the picture of an SVG file to the right of its text.
---@param buf integer
function M.toggle_beside(buf)
  local path = files.absolute(vim.api.nvim_buf_get_name(buf))
  if not vim.uv.fs_stat(path) then
    return vim.notify("Save the file first, the picture is made from it", vim.log.levels.WARN)
  end
  local picture = vim.fn.bufadd(view.SCHEME .. path)
  for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    if vim.api.nvim_win_get_buf(win) == picture then
      return vim.api.nvim_win_close(win, false)
    end
  end
  vim.bo[picture].buflisted = false
  vim.api.nvim_open_win(picture, false, { split = "right", win = 0 })
end

---@param opts {terminal: ImageView.Terminal}
function M.setup(opts)
  terminal, painter = opts.terminal, nil
  vim.api.nvim_clear_autocmds({ group = group })
  local function on(events, pattern, callback)
    vim.api.nvim_create_autocmd(events, { group = group, pattern = pattern, callback = callback })
  end
  local function each(method)
    return function()
      for _, one in pairs(views) do
        one[method](one)
      end
    end
  end
  local refresh = vim.schedule_wrap(each("refresh"))

  on("BufReadCmd", files.patterns(), function(args)
    -- Names such as ssh:// belong to the plugin that made them.
    if not args.file:find("^%a[%w+.-]+://") then
      attach(args.buf, files.absolute(args.file))
    end
  end)
  on("BufReadCmd", view.SCHEME .. "*", function(args)
    vim.bo[args.buf].buftype = "nofile"
    vim.bo[args.buf].bufhidden = "wipe"
    attach(args.buf, files.absolute(args.file:sub(#view.SCHEME + 1)))
  end)
  on({ "BufUnload", "BufWipeout" }, "*", function(args)
    close(args.buf)
  end)
  on({ "BufEnter", "BufLeave", "WinEnter", "WinLeave" }, "*", vim.schedule_wrap(sync_cursor))
  on({ "BufWinEnter", "WinResized", "VimResized", "TabEnter" }, "*", refresh)
  -- Telescope puts a preview into its window without the events above.
  on("User", "TelescopePreviewerLoaded", refresh)
  on("ColorScheme", "*", each("recolor"))
  on("ColorScheme", "*", function()
    vim.api.nvim_set_hl(0, "ImageViewCursor", { blend = 100, nocombine = true })
  end)
  -- The terminal shows another screen while Neovim is suspended.
  on("VimResume", "*", each("restore"))
  on("VimLeavePre", "*", function()
    for buf in pairs(views) do
      close(buf)
    end
    files.remove_all()
  end)
  vim.api.nvim_set_hl(0, "ImageViewCursor", { blend = 100, nocombine = true })
  vim.schedule(files.remove_leftovers)
end

return M
