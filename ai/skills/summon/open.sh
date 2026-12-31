#!/usr/bin/env bash
# Print the stable tmux name so the caller can check identity before sending mail.
set -euo pipefail

if [[ $# != 3 || ( $1 != claude && $1 != codex ) || $2 != /* || ! -d $2 || -z $3 ]]; then
  echo "usage: open.sh {claude|codex} /absolute/folder task-id" >&2
  exit 2
fi
# tmux-continuum counts processes whose command starts with "tmux".
tmux_bin=$(command -v tmux)
[[ $tmux_bin == /* ]] || exit 1
skill=$(CDPATH='' cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
tool=$1
cd -P -- "$2"
root=$PWD

# tmux snapshots the first client's environment for all subsequent sessions, and Claude Code
# sets GIT_EDITOR for its own commands.
for name in "${!CLAUDE@}" "${!CODEX@}" AI_AGENT PAGER_SESSION GIT_EDITOR; do
  case $name in
    CLAUDE_CONFIG_DIR|CODEX_HOME) continue ;;
    *) unset "$name" ;;
  esac
done

if command -v sha256sum >/dev/null 2>&1; then
  hash=(sha256sum)
else
  hash=(shasum -a 256)
fi
key=$(printf '%s\0' "$tool" "$root" "$3" | "${hash[@]}" | cut -c1-16)
[[ $key =~ ^[0-9a-f]{16}$ ]] || exit 1

mux=("$tmux_bin" -L summon -f "$skill/tmux.conf")
if ! "${mux[@]}" has-session -t "=$key" 2>/dev/null; then
  # Bash 3.2 with nounset rejects expanding an empty array.
  prefix=(env)
  if [[ $OSTYPE == linux* ]] && systemctl --user show --property=Version >/dev/null 2>&1; then
    prefix=(systemd-run --user --scope --quiet -p OOMPolicy=continue)
  fi
  # tmux expands -c as a format. Double hashes keep the path literal. The account folders come
  # from this call, not from the one that started the server.
  "${prefix[@]}" "${mux[@]}" new-session -d -x 108 -y 32 -s "$key" -c "${root//\#/##}" \
    env -u CLAUDE_CONFIG_DIR -u CODEX_HOME ${CLAUDE_CONFIG_DIR:+"CLAUDE_CONFIG_DIR=$CLAUDE_CONFIG_DIR"} \
    ${CODEX_HOME:+"CODEX_HOME=$CODEX_HOME"} "$tool"
fi
printf '%s\n' "$key"
