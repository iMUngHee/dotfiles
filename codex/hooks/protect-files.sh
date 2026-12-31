#!/usr/bin/env bash
# PreToolUse hook: block access to sensitive files.
set -euo pipefail

input=$(cat)

if ! command -v jq &>/dev/null; then
  echo "[codex protect-files] Blocked: jq not found." >&2
  exit 2
fi

# Codex custom tools (including apply_patch and code mode) pass raw strings.
# Keep one object shape for the existing command and path checks below.
input=$(printf '%s' "$input" | jq 'if (.tool_input | type) == "string" then .tool_input = {command: .tool_input} else . end')

policy="$(cd -P "$(dirname "$0")" && pwd)/../../ai/lib/protect-files.sh" || exit 2
# Only exit 2 refuses a call. Bash 3.2 leaves a failed source with 1 under set -e, and an
# empty or cut file would leave the checks undefined, so look before and after.
[[ -r "$policy" ]] || exit 2
source "$policy" || exit 2
declare -F check_command >/dev/null || exit 2

# Unlike the Claude hook, this one runs for every tool with no matcher, so it must
# never block a read. Write intent is judged ONLY by payload shape — a write carries
# the bytes it intends to write, a read does not. Deliberately not matched on
# tool_name: substring matching there blocks read-only tools whose names merely
# contain "edit"/"view"/"update" (`editor_view`, `update_view`), and an exact name
# list would go stale as Codex CLI evolves. A create with no content can only target
# a file that does not exist yet, which check_file skips anyway.
is_write_intent() {
  printf '%s' "$input" | jq -e '
    (.tool_input // {}) | (
      has("content") or has("new_string") or has("old_string") or has("patch") or
      has("edits") or has("replacement") or has("new_str") or has("file_text") or
      has("diff")
    )
  ' >/dev/null 2>&1
}

tool=$(printf '%s' "$input" | jq -r '.tool_name // empty' 2>/dev/null)
command_text=$(printf '%s' "$input" | jq -r '
  .tool_input |
  [.command?, .cmd?, .shell_command?, .patch?, .input?, .diff?] |
  map(select(type == "string")) | join("\n")
' 2>/dev/null)

# Both dotted tool namespaces and MCP's double-underscore names retain the
# same command checks as their unqualified counterparts.
tool="${tool##*.}"
case "${tool##*__}" in
  Bash|exec_command|shell_command|local_shell|command)
    if check_command "$command_text"; then
      exit 2
    fi
    ;;
esac

paths=$(printf '%s' "$input" | jq -r '
  .tool_input as $i |
  [
    $i.file_path?,
    $i.path?,
    $i.filename?,
    $i.source_path?,
    $i.destination_path?,
    $i.sourcePath?,
    $i.destinationPath?,
    ($i.files[]?.file_path?),
    ($i.files[]?.path?),
    ($i.edits[]?.file_path?),
    ($i.edits[]?.path?)
  ] | .[] | select(type == "string" and length > 0)
' 2>/dev/null)

# Raw apply_patch input has paths in its headers rather than file_path fields.
patch_paths=$(printf '%s\n' "$command_text" | awk '
  # A CRLF patch would leave .env\r, which no pattern below matches.
  { sub(/\r$/, "") }
  /^\*\*\* (Add|Update|Delete) File: / { sub(/^\*\*\* (Add|Update|Delete) File: /, ""); print }
  /^\*\*\* Move to: / { sub(/^\*\*\* Move to: /, ""); print }
')
paths=$(printf '%s\n%s\n' "$paths" "$patch_paths" | awk 'NF && !seen[$0]++')

[[ -z "$paths" ]] && exit 0

mode=read
if [[ -n "$patch_paths" ]] || is_write_intent; then
  mode=patch
fi

while IFS= read -r path; do
  if check_file "$path" "$mode"; then
    exit 2
  fi
done <<< "$paths"

exit 0
