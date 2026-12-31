-- Pictures: utils/image_view opens image files and SVGs, snacks.nvim draws those in Markdown.
return {
  {
    "folke/snacks.nvim",
    version = "*",
    lazy = true,
    ft = "markdown",
    init = function()
      -- Loads snacks.nvim with the first picture.
      local function terminal()
        return require("snacks").image.terminal
      end
      require("utils.image_view").setup({
        terminal = {
          detect = function(done)
            terminal().detect(done)
          end,
          shows_pictures = function()
            return terminal().env().placeholders == true
          end,
          remote = function()
            return terminal().env().remote == true
          end,
          cell = function()
            local size = terminal().size()
            return { w = size.cell_width, h = size.cell_height, scale = size.scale }
          end,
          request = function(keys)
            terminal().request(keys)
          end,
        },
      })
      vim.api.nvim_create_autocmd("FileType", {
        group = vim.api.nvim_create_augroup("SvgPicture", { clear = true }),
        pattern = "svg",
        callback = function(args)
          vim.keymap.set("n", "<leader>ti", function()
            require("utils.image_view").toggle_beside(args.buf)
          end, { buf = args.buf, desc = "Toggle SVG picture" })
        end,
      })
    end,
    opts = {
      image = {
        -- Image files belong to utils/image_view. An empty list would leave the default one.
        formats = { "none" },
        doc = { max_width = 100, max_height = 30 },
        math = { enabled = false },
        resolve = function(...)
          return require("utils.snacks_image").resolve(...)
        end,
      },
    },
    config = function(_, opts)
      require("utils.snacks_image").setup(opts)
    end,
  },
}
