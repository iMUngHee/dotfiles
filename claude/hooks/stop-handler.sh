#!/usr/bin/env bash
# Stop hook: the final gate, then the notification.
#   1. Format the tracked files this session changed with its edit tools.
#   2. Run the suites ai/lib/repo-suites.sh picks for the files it edited.
#   3. A failing suite blocks the stop (exit 2) up to MAX_RETRIES times. After
#      that the session stops, the person is told, and the next Stop tests again.
# The pre-commit hook covers what was changed through Bash. No type checker runs
# here: that belongs to each project and its CI.
# codex/hooks/stop-gate.sh is the same gate for Codex.

MAX_RETRIES=2
SUITE_TIMEOUT=300
DEADLINE=$((SECONDS + SUITE_TIMEOUT))
HOOK_DIR="$(cd "$(dirname "$0")" && pwd)"

source "$HOOK_DIR/lib/detect-project.sh"

INPUT=$(cat)

# Extract session_id (fallback to PPID if unavailable)
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // empty' 2>/dev/null)
SESSION_ID="${SESSION_ID//[^a-zA-Z0-9_-]/}"
[[ -z "$SESSION_ID" ]] && SESSION_ID="$PPID"
COUNTER_FILE="/tmp/claude-final-gate-${SESSION_ID}"

# post-edit-pipeline.sh records edits in EDITED_LIST. It is taken once: another
# session may change those files later, and formatting would rewrite its work.
# UNCHECKED_LIST holds the same paths until their suites pass.
EDITED_LIST="/tmp/claude-edited-files-${SESSION_ID}"
UNCHECKED_LIST="/tmp/claude-unchecked-files-${SESSION_ID}"
EDITED_FILES=$(sort -u "$EDITED_LIST" 2>/dev/null)
rm -f "$EDITED_LIST"
[[ -n "$EDITED_FILES" ]] && printf '%s\n' "$EDITED_FILES" >> "$UNCHECKED_LIST"

# stdout carries one JSON object, whose message is shown to the person.
MESSAGE=""
say() { MESSAGE+="${MESSAGE:+$'\n'}[final-gate] $1"; }

allow_stop() {
  rm -f "$COUNTER_FILE"
  [[ -n "$MESSAGE" ]] && jq -n --arg message "$MESSAGE" '{systemMessage: $message}'
  "$HOOK_DIR/notify.sh" stop <<< "$INPUT" >/dev/null
  exit 0
}

# --- Format: covers what post-edit-pipeline.sh skipped while debouncing ---
FORMATTED=0
while IFS= read -r file; do
  (( SECONDS < DEADLINE )) || break
  [[ -f "$file" ]] || continue
  root=$(git -C "$(dirname "$file")" rev-parse --show-toplevel 2>/dev/null) || continue
  # Untracked files stay as written.
  [[ -n "$(git -C "$root" --literal-pathspecs diff --name-only HEAD -- "$file" 2>/dev/null)" ]] || continue
  detect_formatter "$file" "$root"
  [[ -z "$FMT_CMD" ]] && continue
  BEFORE=$(file_checksum "$file")
  (cd "$root" && portable_timeout 5 bash -c "$FMT_CMD \"\$1\"" _ "$file") &>/dev/null
  AFTER=$(file_checksum "$file")
  [[ -n "$BEFORE" && "$BEFORE" != "$AFTER" ]] && FORMATTED=$((FORMATTED + 1))
done <<< "$EDITED_FILES"
(( FORMATTED > 0 )) && say "auto-formatted ${FORMATTED} file(s)"

# --- Suites ---
SUITES="$HOME/.config/ai/lib/repo-suites.sh"
[[ -s "$UNCHECKED_LIST" && -f "$SUITES" ]] || allow_stop

REMAINING=$((DEADLINE - SECONDS))
OUTPUT=$(sort -u "$UNCHECKED_LIST" | portable_timeout $((REMAINING > 0 ? REMAINING : 1)) bash "$SUITES" session 2>&1)
STATUS=$?
if (( STATUS == 0 )); then
  rm -f "$UNCHECKED_LIST"
  SKIPPED=$(grep '^SKIPPED ' <<< "$OUTPUT") && say "$SKIPPED"
  allow_stop
fi

(( STATUS == 124 )) && OUTPUT+=$'\n'"FAILED: the suites did not finish within ${SUITE_TIMEOUT}s"
COUNT=$(cat "$COUNTER_FILE" 2>/dev/null)
[[ "$COUNT" =~ ^[0-9]+$ ]] || COUNT=0
if (( COUNT >= MAX_RETRIES )); then
  say "stopped after ${MAX_RETRIES} retries although suites for this session's edits still fail:"$'\n'"$(grep -E '^(FAILED|SHARED|TRUNCATED)' <<< "$OUTPUT")"
  allow_stop
fi
echo $((COUNT + 1)) > "$COUNTER_FILE"
# A Stop hook that exits 2 reaches Claude through stderr alone.
{
  echo "[final-gate] suites for files you edited failed (attempt $((COUNT + 1))/${MAX_RETRIES}). Fix and retry."
  awk '
    /^(SHARED |TRUNCATED:)/ { print; next }
    !/^PASSED / && ++n <= 120 { print }
    END { if (n > 120) print "TRUNCATED: showing first 120 of " n " lines of suite output" }
  ' <<< "$OUTPUT"
} >&2
exit 2
