#!/usr/bin/env bash
# PreToolUse hook of Claude Code and Codex for shell commands: refuses to publish
# where 대협 has not agreed to it. publish-guard.mjs decides, by publish-rules.txt.
# Register it for the shell tool only: a patch of Codex also comes as a `command`.
input=$(cat)

# Most commands publish nothing and end here, before Node starts. In the JSON a
# line break before `gh` is the two characters `\n`.
candidate='push|publish|upload|(\\[nt]|^|[^[:alnum:]_])gh[^[:alnum:]_]|\.(ba|z)?sh'
[[ "$input" =~ $candidate ]] || exit 0

# Only exit code 2 stops the command, so every failure here has to become one.
printf '%s' "$input" | node "$(dirname "$0")/publish-guard.mjs" || {
  [[ $? == 2 ]] || echo "[publish-guard] Blocked: the check itself failed, so this command is not known to be safe." >&2
  exit 2
}
