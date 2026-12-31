#!/usr/bin/env bash
# Inspect the deployed registration, but never evaluate a command from user settings.
set -euo pipefail
case "$1" in
  claude)
    hook="$HOME/.claude/hooks/protect-files.sh"
    tool=Bash
    jq -e '
      [.hooks.PreToolUse[]? | select(any(.hooks[]?; .type == "command" and
        .command == "$HOME/.claude/hooks/protect-files.sh")) | .matcher // ""] as $matchers |
      .disableAllHooks != true and all("Bash", "Edit", "Write"; . as $tool |
        any($matchers[]; . == "" or . == "*" or (. as $matcher | $tool | test("^(\($matcher))$"))))
    ' "$HOME/.claude/settings.json" >/dev/null ;;
  codex)
    hook="$HOME/.config/codex/hooks/protect-files.sh"
    tool=exec_command
    config="$HOME/.codex/config.toml"
    if command -v cygpath >/dev/null; then config=$(cygpath -w "$config"); fi
    hooks=$(yq -p toml -o json '.hooks' "$HOME/.codex/config.toml")
    # The CLI alone can confirm a stored hash still matches the current definition.
    missing=$(jq -r --arg config "$config" '
      . as $hooks | [
        to_entries[] | select(.value | type == "array") |
        (.key | gsub("(?<c>[A-Z])"; "_\(.c)") | ltrimstr("_") | ascii_downcase) as $event |
        .value | to_entries[] | .key as $group |
        .value.hooks | to_entries[] |
        "\($config):\($event):\($group):\(.key)" as $id |
        select(($hooks.state[$id].trusted_hash // "") == "") |
        (.value.command // "" | [scan("[a-zA-Z0-9_-]+\\.sh|gaebu")][0] // $event)
      ] | unique | join(", ")
    ' <<< "$hooks")
    if [[ -n "$missing" ]]; then
      echo "WARN: Codex hooks without recorded approval, review in /hooks: $missing" >&2
    fi
    jq -e 'any(.PreToolUse[]?; (.matcher // "") == "" and
      any(.hooks[]?; .type == "command" and .command == "$HOME/.config/codex/hooks/protect-files.sh"))
    ' <<< "$hooks" >/dev/null ;;
  *) exit 1 ;;
esac

# A missing dependency also fails closed. Check for the specific refusal.
[[ "$hook" -ef "$(dirname "$0")/../../$1/hooks/protect-files.sh" ]] || exit 1
status=0
message=$("$hook" 2>&1 <<< "{\"tool_name\":\"$tool\",\"tool_input\":{\"command\":\"cat fixture.key\"}}") || status=$?
[[ $status == 2 && "$message" == *"sensitive pattern '.key'"* ]] || exit 1
echo "$1 protect-files.sh registered, direct probe blocked fixture.key (automatic execution unverified)"
