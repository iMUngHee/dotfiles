# Neovim Config

Requires **Neovim 0.13+** (uses `vim.lsp.config()`, the `after/lsp/` native config pattern, and the `buf` key of `nvim_create_autocmd()`).

## Bootstrap

This config lives inside a dotfiles repo rooted at `~/.config`.

```bash
# Fresh machine (no ~/.config yet)
git clone <repo> ~/.config

# Existing ~/.config — clone to temp and merge
git clone <repo> /tmp/dotfiles
cp -r /tmp/dotfiles/nvim ~/.config/nvim

# Launch nvim — lazy.nvim auto-bootstraps on first run
nvim
# Then run :Lazy sync to install plugins at pinned versions (lazy-lock.json)
```

Plugins, LSP servers (`mason-lspconfig`), and formatters/linters (`mason-tool-installer`) install automatically on first launch.

## System Dependencies

Must be installed **before** first launch. Mason and plugins cannot provide these.

| Dependency | Required by | Install |
|---|---|---|
| git | lazy.nvim bootstrap, gitsigns, diffview | (system) |
| C compiler (gcc/clang) | treesitter parser compilation, telescope-fzf-native | `xcode-select --install` (macOS) / `apt install build-essential` (Linux) |
| make | telescope-fzf-native (`build = "make"`) | (bundled with above) |
| Node.js + npm | prettierd, eslint_d, cspell_ls, typescript-tools.nvim | `brew install node` / [nvm](https://github.com/nvm-sh/nvm) |
| Python 3 + pip | beautysh, nginx_language_server (mason installs via pip) | `brew install python` / `apt install python3 python3-pip` |
| [ripgrep](https://github.com/BurntSushi/ripgrep) (rg) | telescope live_grep, todo-comments search | `brew install ripgrep` / `apt install ripgrep` |
| [fd](https://github.com/sharkdp/fd) (optional) | telescope find_files (faster alternative to `find`) | `brew install fd` / `apt install fd-find` |
| ImageMagick 7 with librsvg (optional) | [pictures](#pictures) | `brew install imagemagick librsvg` / `pacman -S imagemagick librsvg libheif` / `winget install ImageMagick.ImageMagick` |
| [Nerd Font](https://www.nerdfonts.com/) | icons (devicons, bufferline, neo-tree, lualine, etc.) | e.g. `brew install --cask font-fira-code-nerd-font` |

### Linux-only

| Dependency | Required by | Install |
|---|---|---|
| `xclip` or `xsel` (X11) / `wl-clipboard` (Wayland) | `clipboard = "unnamedplus"` (system clipboard yank/paste) | `apt install xclip` / `apt install wl-clipboard` |
| `trash-cli` | oil.nvim `delete_to_trash = true` | `apt install trash-cli` (provides `trash-put`) |

> Install examples use `apt` (Debian/Ubuntu). On Arch/Omarchy use `pacman -S wl-clipboard trash-cli` (or `omarchy-pkg-add`); `arch/packages.sh` already installs the rest of the toolchain. On Fedora use `dnf`.

On macOS, clipboard works via `pbcopy`/`pbpaste` (built-in) and oil.nvim uses the system trash API.

## Language-Specific Dependencies

Only needed if you work with that language. Without them the corresponding LSP/formatter silently skips.

### Java / Kotlin / Groovy

**JDK 17 or later** required. Mason installs the LSP binaries (jdtls, groovyls, kotlin_lsp) but they need a JVM to run.

```bash
# macOS
brew install openjdk@21          # or any version >= 17

# Linux
sudo apt install openjdk-21-jdk  # or any version >= 17
```

`palantir-java-format` (conform.nvim formatter for Java) is **not** managed by mason.
It ships as a fat JAR; a native binary can be built with GraalVM for faster startup.

```bash
# Option 1: JAR (requires JDK at runtime)
#   Download from https://github.com/palantir/palantir-java-format/releases
#   Place the jar somewhere persistent and create a wrapper script:
mkdir -p ~/.local/share/palantir-java-format
curl -Lo ~/.local/share/palantir-java-format/palantir-java-format.jar \
  "https://github.com/palantir/palantir-java-format/releases/latest/download/palantir-java-format.jar"

cat > ~/.local/bin/palantir-java-format << 'EOF'
#!/bin/sh
exec java -jar ~/.local/share/palantir-java-format/palantir-java-format.jar "$@"
EOF
chmod +x ~/.local/bin/palantir-java-format

# Option 2: Native binary via GraalVM (no JDK needed at runtime, ~10x faster)
#   Requires GraalVM JDK with native-image:
#     brew install --cask graalvm-jdk   # macOS
#     gu install native-image            # or: sdk install java 21.0.2-graal
native-image -jar palantir-java-format.jar palantir-java-format
mv palantir-java-format ~/.local/bin/
```

Ensure `~/.local/bin` is in your `PATH`.

### Rust

`rust_analyzer` is mason-managed, but `rustfmt` (conform.nvim formatter) ships with the Rust toolchain:

```bash
# Install Rust toolchain (includes rust_analyzer source, rustfmt)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
rustup component add rustfmt
```

### Swift

Neither `sourcekit-lsp` nor `swift-format` are mason-managed:

```bash
# sourcekit-lsp (LSP server)
xcode-select --install                     # macOS (bundled with Xcode CLI tools)
# Linux: install Swift toolchain from swift.org, sourcekit-lsp must be in PATH

# swift-format (conform.nvim formatter)
brew install swift-format                   # macOS
# Linux: build from source — https://github.com/apple/swift-format
```

### Go

Go toolchain must be installed. `gopls`, `gofumpt`, `goimports` are mason-managed.

```bash
brew install go   # or https://go.dev/dl/
```

### C# / F#

**.NET SDK** required (runtime alone is not enough). Without it, `csharpier`, `fantomas`, and `roslyn` are skipped by mason-tool-installer.

```bash
winget install Microsoft.DotNet.SDK.8   # Windows
brew install dotnet-sdk                 # macOS
sudo pacman -S dotnet-sdk               # Arch / Omarchy
```

C# uses the Roslyn server through `roslyn.nvim`; the `roslyn` package comes from the `Crashdummyy/mason-registry` registry (same version as vscode-csharp). Use `:Roslyn target` to switch solutions.

### JavaScript / TypeScript

Node.js (listed in system dependencies above) covers everything. `typescript-tools.nvim` uses the project-local `typescript` package (`node_modules`). For projects without it:

```bash
npm install -g typescript
```

### Lean / TLA+

Lean needs **elan** on PATH; `lean.nvim` starts the server through `lake serve`, and elan installs the version a project pins in `lean-toolchain`. TLA+ highlighting comes from the treesitter `tlaplus` parser; `:TLC [cfg]` in a `.tla` buffer model-checks it with the TLA+ tools the project pins in `mise.toml` (`github:tlaplus/tlaplus`, plus Java), against `<spec>.cfg` unless a cfg is given.

```bash
brew install elan-init mise   # macOS
```

## Pictures

Needs ImageMagick 7 and one of these terminals. Any other one gets a message and `o` for the system
viewer.

| Terminal | Pictures and SVG | In Markdown |
|---|---|---|
| Ghostty, kitty, also in tmux with `allow-passthrough on` | yes | yes |
| Windows Terminal 1.22 or later, foot and others with Sixel, also in tmux | yes, with 256 colors at a time | no |

- **Image files** (png, jpg, gif, webp, bmp, tiff, heic, avif, ico) open as the picture, also in the
  preview of a file finder.
- **GIF** plays while it is seen. Over ssh it starts paused in a terminal with Sixel, and shows only
  its first frame in the others. An animated WebP or PNG always shows the first frame.
- **SVG** opens as text. `<leader>ti` shows or hides the picture beside it, which follows every save.
- **Markdown** shows the pictures it links to on this machine. Remote ones are not fetched.

| Key | In a picture |
|---|---|
| `+` `-`, mouse wheel | zoom |
| `0` / `1` | fit the window / one screen pixel per image pixel |
| `h` `j` `k` `l`, arrows, drag | move |
| `n` / `p` | next / previous picture in the folder |
| `Enter` | pause or play a GIF |
| `b` | backdrop of transparent parts: checker, white, black |
| `o` | system viewer |

## Private Config

`lua/private/` is git-ignored. See [`lua/private/README.md`](lua/private/README.md) for optional local files.

## Structure

```
init.lua                  -- Entry point: loads common/, sets up lazy.nvim
lua/
  common/
    init.lua              -- lazy.nvim bootstrap, mason PATH injection
    options.lua           -- vim.opt / vim.g settings, ephemeral buffer autocmds
    mappings.lua          -- Global keymaps, LspAttach keymaps
    diagnostic.lua        -- vim.diagnostic.config()
    file_line.lua         -- `nvim path:line` opens that line
    no_trace.lua          -- Keeps token and key files out of undo, swap, backup, ShaDa and the clipboard
  plugins/
    00_core.lua           -- plenary.nvim
    10_colorscheme.lua    -- catppuccin
    20_ui.lua             -- lualine, bufferline, dashboard, noice, dressing, indent, scrollview, marks, which-key, colorizer
    30_files.lua          -- neo-tree, oil, project.nvim, auto-session
    35_images.lua         -- picture viewer, snacks.nvim (pictures in Markdown)
    40_telescope.lua      -- telescope, fzf-native (with runtime case-sensitivity toggle)
    50_treesitter.lua     -- treesitter, treesitter-context, rainbow-delimiters
    60_lsp.lua            -- mason, mason-lspconfig, nvim-lspconfig, roslyn.nvim, typescript-tools, nvim-cmp
    65_formal.lua         -- lean.nvim (Lean 4 server, infoview, unicode input)
    70_git.lua            -- gitsigns, diffview
    80_formatter.lua      -- mason-tool-installer, nvim-lint, conform.nvim
    90_misc.lua           -- trouble, todo-comments, zen-mode
  utils/
    root.lua              -- Project root detection (nearest marker -> cwd)
    buffer_stack.lua      -- Closed-buffer stack for bufferline reopen (<leader>bu)
    file_ref.lua          -- @path references for <leader>l/L
    image_view/           -- Picture viewer. view: one buffer; *_painter: the ways to show it; terminal: which one
    snacks_image.lua      -- Corrections of snacks.nvim's pictures in Markdown
  private/                -- git-ignored; machine-local plugin specs (see private/README.md)
after/
  lsp/                    -- Neovim 0.11+ native per-server LSP config
    lua_ls.lua
    sourcekit.lua         -- swift/objc only (clangd handles c/cpp), shares .build scratch path
    cspell_ls.lua         -- Custom root_dir to avoid attaching to non-project buffers
    jdtls.lua             -- JDK 17+ required; lombok support, jdt:// classfile handler
  ftplugin/
    tla.lua               -- :TLC model-checks the current TLA+ spec
tests/
  harness.lua             -- Shared by the specs
  file_ref_spec.lua       -- Headless checks for the @path references and path:line
  image_view_spec.lua     -- Headless checks for the picture viewer
  no_trace_spec.lua       -- Headless checks for common/no_trace
queries/
  dockerfile/
    injections.scm        -- Shell injection for Dockerfile heredoc blocks
```
