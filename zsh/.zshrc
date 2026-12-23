#
# ~/.zshenv
# export ZDOTDIR="$HOME/.config/zsh"
# export ZSHRC_PATH="$ZDOTDIR/.zshrc"
#

if [ -x /opt/homebrew/bin/brew ]; then
	eval "$(/opt/homebrew/bin/brew shellenv)"
elif [ -x /home/linuxbrew/.linuxbrew/bin/brew ]; then
	eval "$(/home/linuxbrew/.linuxbrew/bin/brew shellenv)"
fi

# Shell core
typeset -U path                 # PATH 중복 엔트리 자동 제거
setopt PUSHD_SILENT             # pushd/popd 스택 출력 억제
setopt GLOB_DOTS                # glob이 dotfile도 매칭
setopt HIST_FIND_NO_DUPS        # Ctrl+R 검색 시 중복 건너뜀
setopt HIST_REDUCE_BLANKS       # 히스토리 저장 시 불필요한 공백 제거
HISTSIZE=100000
SAVEHIST=100000

# Requried
export ZSH="$HOME/.oh-my-zsh"
export ZSH_CUSTOM="$ZDOTDIR/custom"
export LANG=en_US.UTF-8
export BAT_THEME="Catppuccin Mocha"
export EDITOR=nvim

ZSH_THEME=""

plugins=(
	git
	fzf-tab
	zsh-autosuggestions
	zsh-syntax-highlighting
	zsh-history-substring-search
)

source $ZSH_CUSTOM/themes/catppuccin_mocha-zsh-syntax-highlighting.zsh
source $ZSH/oh-my-zsh.sh

# Custom prompt: full path + git + newline arrow (Catppuccin Mocha truecolor)
# Must be AFTER oh-my-zsh source (lib/theme-and-appearance.zsh overwrites defaults)
_c() { printf "%%{\\e[38;2;%d;%d;%dm%%}" "$1" "$2" "$3"; }
PROMPT="$(_c 137 180 250)%~%f \$(git_prompt_info)
%(?:$(_c 166 227 161):$(_c 243 139 168))➜%f "
ZSH_THEME_GIT_PROMPT_PREFIX="$(_c 203 166 247)git:($(_c 166 227 161)"
ZSH_THEME_GIT_PROMPT_SUFFIX="%f "
ZSH_THEME_GIT_PROMPT_DIRTY="$(_c 203 166 247)) $(_c 249 226 175)✗"
ZSH_THEME_GIT_PROMPT_CLEAN="$(_c 203 166 247)) $(_c 166 227 161)✔"
unfunction _c 2>/dev/null

# history-substring-search keybinds (↑/↓, C-p/C-n)
bindkey '^[[A' history-substring-search-up
bindkey '^[[B' history-substring-search-down
bindkey '^P' history-substring-search-up
bindkey '^N' history-substring-search-down

# Script
conditional_eval() {
	local cmd="$1"
	shift

	if command -v "$cmd" >/dev/null; then
		eval "$("$cmd" "$@")"
	fi
}

# The packaged Codex launcher passes -c, which forces an embedded app server.
# Put the binary's directory right before /usr/bin so Omarchy account dispatch
# still wins. This must run before `mise activate`: mise rebuilds PATH at every
# prompt from what it saw then, and moves later additions to the end.
() {
	local packaged=/usr/lib/openai-codex/bin
	[[ -x $packaged/codex ]] || return 0
	path=(${path:#$packaged})
	local i=${path[(ie)/usr/bin]}
	if (( i <= $#path )); then
		path=(${path[1,i-1]} $packaged ${path[i,-1]})
	fi
}

## Runtime version manager — fnm where it exists, mise otherwise.
## Only one of them, never both: each puts a node shim on PATH, and with both
## active the one evaluated later silently decides which node wins.
## macOS installs fnm and mise from the Brewfile, but there mise only pins
## toolchains (Temurin, TLA+ tools) and has no node, so fnm must win.
## The Arch/Omarchy tier has no fnm at all (arch/packages.sh drops it on
## purpose) and pins node, claude, codex and gh in ~/.config/mise/config.toml.
if command -v fnm >/dev/null; then
	conditional_eval fnm env --use-on-cd
else
	conditional_eval mise activate zsh
fi

## thefuck
conditional_eval thefuck --alias plz

## zoxide
conditional_eval zoxide init zsh

## fzf
export FZF_DEFAULT_COMMAND='fd --type f --hidden --follow --exclude .git'
export FZF_CTRL_T_COMMAND="$FZF_DEFAULT_COMMAND"
export FZF_CTRL_T_OPTS="--bind 'ctrl-h:transform:[[ \$FZF_PROMPT =~ hidden ]] &&
  echo \"reload(fd --type f --follow --exclude .git)+change-prompt(> )\" ||
  echo \"reload(fd --type f --hidden --follow --exclude .git)+change-prompt(hidden> )\"'"
export FZF_ALT_C_COMMAND='fd --type d --hidden --follow --exclude .git'
export FZF_ALT_C_OPTS="--bind 'ctrl-h:transform:[[ \$FZF_PROMPT =~ hidden ]] &&
  echo \"reload(fd --type d --follow --exclude .git)+change-prompt(> )\" ||
  echo \"reload(fd --type d --hidden --follow --exclude .git)+change-prompt(hidden> )\"'"
export FZF_DEFAULT_OPTS=" \
  --color=bg+:#313244,bg:#1e1e2e,spinner:#f5e0dc,hl:#f38ba8 \
  --color=fg:#cdd6f4,header:#f38ba8,info:#cba6f7,pointer:#f5e0dc \
  --color=marker:#b4befe,fg+:#cdd6f4,prompt:#cba6f7,hl+:#f38ba8 \
  --color=selected-bg:#45475a"
source <(fzf --zsh)

# fzf-tab (inherits Catppuccin colors from FZF_DEFAULT_OPTS)
zstyle ':fzf-tab:*' use-fzf-default-opts yes
zstyle ':completion:*:descriptions' format '[%d]'

# $PATH
export PATH="$HOME/.local/share/nvim/mason/bin:$PATH"
[ -d "$HOME/.local/bin" ] && export PATH="$HOME/.local/bin:$PATH"
[ -d /opt/homebrew/opt/rustup/bin ] && export PATH="/opt/homebrew/opt/rustup/bin:$PATH"

# Alias
# buu means "update everything this machine owns", one spelling per platform —
# brew on macOS, winget + the four things it cannot reach on Windows
# (windows/profile.ps1), and arch/scripts/update-all.sh here, where `omarchy
# update` already covers pacman, the AUR and mise in one call.
# Checked in this order because omarchy is the more specific condition: a
# Linuxbrew box has brew and no omarchy, and falls through to the Mac command.
if command -v omarchy >/dev/null; then
      alias buu="$HOME/.config/arch/scripts/update-all.sh"
else
      alias buu="brew update;brew upgrade -y"
fi
alias l="eza -alH --icons --git --color=always"
alias vim="nvim"
alias vi="nvim"
if [[ "$OSTYPE" == darwin* ]]; then
	alias ulock="open -a ScreenSaverEngine"
else
	alias ulock="loginctl lock-session"
fi

# Keep AI assistant tmux pane labels scoped while preserving the cwd.
_ai_run_named_window() {
	local window_label="$1"
	local command_name="${2:-$1}"
	shift
	shift
	local start_dir="$PWD"
	local old_pane_label=""
	local had_old_pane_label=0

	if [[ -n "${TMUX:-}" ]] && command -v tmux >/dev/null 2>&1; then
		if old_pane_label="$(tmux show-options -p -v @ai_pane_label 2>/dev/null)"; then
			had_old_pane_label=1
		fi
		tmux set-option -p @ai_pane_label "$window_label" 2>/dev/null || true
	fi

	{
		command "$command_name" "$@"
	} always {
		if [[ -n "${TMUX:-}" ]] && command -v tmux >/dev/null 2>&1; then
			if (( had_old_pane_label )); then
				tmux set-option -p @ai_pane_label "$old_pane_label" 2>/dev/null || true
			else
				tmux set-option -p -u @ai_pane_label 2>/dev/null || true
			fi
		fi
		cd "$start_dir"
	}
}

claude() {
	_ai_run_named_window claude claude "$@"
}

codex() {
	_ai_run_named_window codex codex "$@"
}

# Utils
source $ZSH_CUSTOM/functions.zsh

# Loads private
if [ -r $ZDOTDIR/private.sh ]; then
	source $ZDOTDIR/private.sh
fi
