#!/usr/bin/env bash
INPUT=$(cat)

if ! command -v jq &>/dev/null; then
  echo "Blocked: jq not found — failing closed for safety." >&2
  exit 2
fi

# Resolve Claude's hooks directory symlink before looking up the shared policy.
policy="$(cd -P "$(dirname "$0")" && pwd)/../../ai/lib/protect-files.sh" || exit 2
# Only exit 2 refuses a call. Bash 3.2 leaves a failed source with 1 under set -e, and an
# empty or cut file would leave the checks undefined, so look before and after.
[[ -r "$policy" ]] || exit 2
source "$policy" || exit 2
declare -F check_command >/dev/null || exit 2

TOOL=$(echo "$INPUT" | jq -r '.tool_name // empty')

case "$TOOL" in
  Bash)
    CMD=$(echo "$INPUT" | jq -r '.tool_input.command // empty')
    if check_command "$CMD"; then
      exit 2
    fi
    ;;

  Edit|Write)
    # Write tools: enforce secret patterns AND write-protected config files.
    FILE=$(echo "$INPUT" | jq -r '.tool_input.file_path // empty')
    [[ -z "$FILE" ]] && exit 0
    if check_file "$FILE" write; then
      exit 2
    fi
    ;;

  Read|*)
    # Read (and unknown tools): enforce secret patterns only — write-protected
    # config (shell rc, git/mcp config) stays readable.
    FILE=$(echo "$INPUT" | jq -r '.tool_input.file_path // empty')
    [[ -z "$FILE" ]] && exit 0
    if check_file "$FILE" read; then
      exit 2
    fi
    ;;
esac

exit 0
