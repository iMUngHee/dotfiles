#!/usr/bin/env bash
# UserPromptSubmit hook: block prompts containing accidentally pasted secrets
# Exit 2 (block) if a secret is detected or the prompt cannot be read, exit 0
# (allow) otherwise. A blocked prompt never reaches the model, but Claude Code
# can still keep it in the local transcript and prompt history.

if ! command -v jq &>/dev/null; then
  echo "[prompt-guard] Blocked: jq not found." >&2
  exit 2
fi

INPUT=$(cat)
# `input` under -n fails on empty stdin, which a plain filter would accept.
if ! PROMPT=$(printf '%s' "$INPUT" | jq -rn '
  input | [.prompt, .message] | map(strings) |
  if length > 0 then .[0] else error("no prompt field") end
' 2>/dev/null); then
  echo "[prompt-guard] Blocked: the hook input has no readable prompt." >&2
  exit 2
fi

[[ -z "$PROMPT" ]] && exit 0

# High-confidence secret patterns combined into single regex (1 grep instead of 11)
COMBINED_PATTERN='AKIA[0-9A-Z]{16}'
COMBINED_PATTERN+='|ghp_[0-9a-zA-Z]{36}'
COMBINED_PATTERN+='|gho_[0-9a-zA-Z]{36}'
COMBINED_PATTERN+='|ghs_[0-9a-zA-Z]{36}'
COMBINED_PATTERN+='|ghu_[0-9a-zA-Z]{36}'
COMBINED_PATTERN+='|github_pat_[0-9a-zA-Z_]{22,}'
COMBINED_PATTERN+='|xox[bpars]-[0-9a-zA-Z-]{10,}'
COMBINED_PATTERN+='|AIza[0-9A-Za-z_-]{35}'
COMBINED_PATTERN+='|-----BEGIN[[:space:]]+(RSA |EC |OPENSSH )?PRIVATE KEY-----'
COMBINED_PATTERN+='|sk-[0-9a-zA-Z]{20,}'
# sk-ant-, sk-proj-: the dashes also occur in words such as task-management-...,
# so this form needs a character before it that cannot belong to a word.
COMBINED_PATTERN+='|(^|[^0-9a-zA-Z])sk-[0-9a-zA-Z_-]{20,}'
COMBINED_PATTERN+='|((password|passwd|secret|api_key|apikey|access_token)[[:space:]]*[:=][[:space:]]*['"'"'""]?[A-Za-z0-9/+=_-]{16,})'

if printf '%s\n' "$PROMPT" | grep -qE "$COMBINED_PATTERN"; then
  MATCH=$(printf '%s\n' "$PROMPT" | grep -oE "$COMBINED_PATTERN" | head -1)
  [[ "$MATCH" == ?sk-* ]] && MATCH="${MATCH:1}"
  MASKED="${MATCH:0:8}..."
  echo "[prompt-guard] Blocked: detected potential secret (${MASKED})." >&2
  echo "Remove the secret from your prompt and try again." >&2
  # Without this the block message repeats the submitted prompt, secret included.
  echo '{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","suppressOriginalPrompt":true}}'
  exit 2
fi

exit 0
