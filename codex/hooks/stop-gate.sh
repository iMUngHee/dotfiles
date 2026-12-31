#!/usr/bin/env bash
# Stop hook: the final gate, then the notification.
#   1. Format the tracked files this session changed with its edit tools.
#   2. Run the suites ai/lib/repo-suites.sh picks for the files it edited.
#   3. A failing suite blocks the stop (exit 2) up to MAX_RETRIES times. After
#      that the session stops, the person is told, and the next Stop tests again.
# The pre-commit hook covers what was changed through the shell. No type checker
# runs here: that belongs to each project and its CI.
# claude/hooks/stop-handler.sh is the same gate for Claude Code.
set -euo pipefail

MAX_RETRIES=2
SUITE_TIMEOUT=300
deadline=$((SECONDS + SUITE_TIMEOUT))
HOOK_DIR="$(cd "$(dirname "$0")" && pwd)"

source "$HOOK_DIR/lib/detect-project.sh"

input=$(cat)
session_id=$(printf '%s' "$input" | jq -r '.session_id // "default"' 2>/dev/null || true)
session_id="${session_id//[^a-zA-Z0-9_-]/}"
[[ -n "$session_id" ]] || session_id="$PPID"
counter_file="/tmp/codex-final-gate-${session_id}"

# post-edit-pipeline.sh records edits in edited_list. It is taken once: another
# session may change those files later, and formatting would rewrite its work.
# unchecked_list holds the same paths until their suites pass.
edited_list="/tmp/codex-edited-files-${session_id}"
unchecked_list="/tmp/codex-unchecked-files-${session_id}"
edited_files=$(sort -u "$edited_list" 2>/dev/null || true)
rm -f "$edited_list"
[[ -z "$edited_files" ]] || printf '%s\n' "$edited_files" >> "$unchecked_list"

# stdout carries one JSON object, whose message is shown to the person.
message=""
say() { message+="${message:+$'\n'}[codex final-gate] $1"; }

allow_stop() {
  rm -f "$counter_file"
  [[ -z "$message" ]] || jq -n --arg message "$message" '{systemMessage: $message}'
  "$HOOK_DIR/notify.sh" stop <<< "$input" >/dev/null || true
  exit 0
}

# --- Format: covers what post-edit-pipeline.sh skipped while debouncing ---
formatted=0
while IFS= read -r file; do
  (( SECONDS < deadline )) || break
  [[ -f "$file" ]] || continue
  root=$(git -C "$(dirname "$file")" rev-parse --show-toplevel 2>/dev/null) || continue
  # Untracked files stay as written.
  [[ -n "$(git -C "$root" --literal-pathspecs diff --name-only HEAD -- "$file" 2>/dev/null || true)" ]] || continue
  detect_formatter "$file" "$root"
  [[ -n "$FMT_CMD" ]] || continue
  before=$(file_checksum "$file")
  (cd "$root" && portable_timeout 5 bash -c "$FMT_CMD \"\$1\"" _ "$file") &>/dev/null || true
  after=$(file_checksum "$file")
  if [[ -n "$before" && "$before" != "$after" ]]; then formatted=$((formatted + 1)); fi
done <<< "$edited_files"
(( formatted == 0 )) || say "auto-formatted ${formatted} file(s)"

# --- Suites ---
suites="$HOME/.config/ai/lib/repo-suites.sh"
[[ -s "$unchecked_list" && -f "$suites" ]] || allow_stop

remaining=$((deadline - SECONDS))
status=0
output=$(sort -u "$unchecked_list" | portable_timeout $((remaining > 0 ? remaining : 1)) bash "$suites" session 2>&1) || status=$?
if (( status == 0 )); then
  rm -f "$unchecked_list"
  if skipped=$(grep '^SKIPPED ' <<< "$output"); then say "$skipped"; fi
  allow_stop
fi

if (( status == 124 )); then output+=$'\n'"FAILED: the suites did not finish within ${SUITE_TIMEOUT}s"; fi
count=$(cat "$counter_file" 2>/dev/null || true)
[[ "$count" =~ ^[0-9]+$ ]] || count=0
if (( count >= MAX_RETRIES )); then
  say "stopped after ${MAX_RETRIES} retries although suites for this session's edits still fail:"$'\n'"$(grep -E '^(FAILED|SHARED|TRUNCATED)' <<< "$output" || true)"
  allow_stop
fi
echo $((count + 1)) > "$counter_file"
{
  echo "[codex final-gate] suites for files you edited failed (attempt $((count + 1))/${MAX_RETRIES}). Fix and retry."
  awk '
    /^(SHARED |TRUNCATED:)/ { print; next }
    !/^PASSED / && ++n <= 120 { print }
    END { if (n > 120) print "TRUNCATED: showing first 120 of " n " lines of suite output" }
  ' <<< "$output"
} >&2
exit 2
