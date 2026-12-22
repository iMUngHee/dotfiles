#!/usr/bin/env bash
# PostToolUse hook (Edit|Write): auto-format. No type checker runs here: that
# belongs to each project and to the language skills.
# Debounce gates the formatting, not the record of edited files
# Always exit 0 (informational only, never block)

DEBOUNCE_SEC=30
HOOK_DIR="$(cd "$(dirname "$0")" && pwd)"

source "$HOOK_DIR/lib/detect-project.sh"

INPUT=$(cat)
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // empty' 2>/dev/null)
SESSION_ID="${SESSION_ID//[^a-zA-Z0-9_-]/}"
FILE=$(echo "$INPUT" | jq -r '.tool_input.file_path // .tool_input.file // .tool_input.path // empty')

DEBOUNCE_FILE="/tmp/claude-pipeline-last-${SESSION_ID:-default}"
[[ -z "$FILE" ]] && exit 0

# Record the edit before the debounce can skip it: stop-handler.sh formats only
# the files this session edited.
[[ -n "$SESSION_ID" ]] && physical_path "$FILE" >> "/tmp/claude-edited-files-${SESSION_ID}"

PROJECT_ROOT=$(detect_project_root)
[[ -z "$PROJECT_ROOT" ]] && exit 0

# Debounce: skip entire pipeline if last run was recent
if [[ -f "$DEBOUNCE_FILE" ]]; then
  LAST=$(cat "$DEBOUNCE_FILE" 2>/dev/null)
  NOW=$(date +%s)
  if [[ -n "$LAST" ]] && (( NOW - LAST < DEBOUNCE_SEC )); then
    exit 0
  fi
fi
date +%s > "$DEBOUNCE_FILE"

detect_formatter "$FILE" "$PROJECT_ROOT"

# --- Stage 1: Auto-format ---
if [[ -n "$FMT_CMD" ]]; then
  CHECKSUM_BEFORE=$(file_checksum "$FILE")
  if [[ -n "$CHECKSUM_BEFORE" ]]; then
    # Run formatter with 5s timeout (portable_timeout for macOS)
    portable_timeout 5 bash -c "$FMT_CMD \"\$1\"" _ "$FILE" &>/dev/null
    CHECKSUM_AFTER=$(file_checksum "$FILE")
    if [[ "$CHECKSUM_BEFORE" != "$CHECKSUM_AFTER" ]]; then
      FMT_NAME="${FMT_CMD%% *}"
      FMT_NAME="${FMT_NAME##*/}"
      echo "[auto-format] $FMT_NAME formatted $(basename "$FILE")"
    fi
  fi
fi

exit 0
