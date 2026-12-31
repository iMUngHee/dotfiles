-- Opens `path:line` and `path:line:column`, as compilers and assistants print them, at that place.
-- On Windows a name that ends in a colon fails to open without this event, so `path:line:` does nothing there.
vim.api.nvim_create_autocmd("BufNewFile", {
  group = vim.api.nvim_create_augroup("FileLine", { clear = true }),
  pattern = "*:[0-9]*",
  nested = true,
  callback = function(args)
    local path, line, rest = args.match:match("^(.-):(%d+)([:%d~-]*)$")
    -- A plugin that loads a buffer in the background has no window to move.
    if not path or vim.fn.filereadable(path) == 0 or vim.fn.win_gettype() ~= "" then
      return
    end
    vim.cmd("keepalt edit " .. vim.fn.fnameescape(path))
    -- Not now: the BufNewFile callbacks that run after this one still use the buffer.
    vim.schedule(function()
      pcall(vim.api.nvim_buf_delete, args.buf, { force = true })
    end)
    line = math.min(math.max(tonumber(line), 1), vim.api.nvim_buf_line_count(0))
    local column = math.min(tonumber(rest:match("^:(%d+)")) or 1, #vim.fn.getline(line))
    vim.api.nvim_win_set_cursor(0, { line, math.max(column - 1, 0) })
  end,
})
