#!/usr/bin/env bash
# A file-writing tool supplies the literal prompt between "new" and the call.
set -eu
base=${TMPDIR:-/tmp}
if [[ "$base" == [a-zA-Z]:* ]] && command -v cygpath >/dev/null; then
  base=$(cygpath -u "$base")
fi
base=${base%/}
case "$base" in
  *"'"*|*$'\n'*) echo "Unsafe temporary path" >&2; exit 2 ;;
  /*) ;;
  *) echo "An absolute temporary path is required" >&2; exit 2 ;;
esac
if [[ $# == 1 && $1 == new ]]; then
  exec mktemp -d "$base/ask.XXXXXXXXXX"
fi

[[ $# == 2 ]] || { echo "Expected a target and prompt directory" >&2; exit 2; }
dir=$2
[[ "${dir%/*}" == "$base" && "${dir##*/}" =~ ^ask\.[a-zA-Z0-9]{10}$ &&
   -d "$dir" && ! -L "$dir" && -O "$dir" ]] || { echo "Invalid prompt directory" >&2; exit 2; }
prompt="$dir/prompt.txt"
trap 'rm -f "$prompt"; rmdir "$dir"' EXIT
[[ -f "$prompt" && ! -L "$prompt" && -s "$prompt" ]] || { echo "Missing or empty prompt" >&2; exit 2; }

case "$1" in
  codex)
    set -- codex exec --sandbox read-only --ephemeral --skip-git-repo-check -
    ;;
  claude|claude-text)
    if [[ $1 == claude ]]; then
      set -- --tools Read,Glob,Grep --allowedTools Read,Glob,Grep
    else
      set -- --tools ""
    fi
    set -- claude -p --restricted --strict-mcp-config --disable-slash-commands "$@" \
      --permission-mode dontAsk --no-session-persistence --output-format text \
      --append-system-prompt "Answer only. Do not modify any files. If the request requires file changes, refuse and explain what would need to change."
    ;;
  *) echo "Unknown question target" >&2; exit 2 ;;
esac

timer=$(command -v gtimeout || command -v timeout) || {
  echo "GNU timeout required (on macOS install coreutils)" >&2
  exit 127
}
"$timer" 600 "$@" < "$prompt"
