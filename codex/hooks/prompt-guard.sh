#!/usr/bin/env bash
# UserPromptSubmit hook: block prompts that contain high-confidence secrets.
set -euo pipefail

input=$(cat)

if ! command -v jq &>/dev/null; then
  echo "[codex prompt-guard] Blocked: jq not found." >&2
  exit 2
fi

prompt=$(printf '%s' "$input" | jq -r '.prompt // .message // empty' 2>/dev/null)
[[ -z "$prompt" ]] && exit 0

combined_pattern='AKIA[0-9A-Z]{16}'
combined_pattern+='|ghp_[0-9a-zA-Z]{36}'
combined_pattern+='|gho_[0-9a-zA-Z]{36}'
combined_pattern+='|ghs_[0-9a-zA-Z]{36}'
combined_pattern+='|ghu_[0-9a-zA-Z]{36}'
combined_pattern+='|github_pat_[0-9a-zA-Z_]{22,}'
combined_pattern+='|xox[bpars]-[0-9a-zA-Z-]{10,}'
combined_pattern+='|AIza[0-9A-Za-z_-]{35}'
combined_pattern+='|-----BEGIN[[:space:]]+(RSA |EC |OPENSSH )?PRIVATE KEY-----'
combined_pattern+='|sk-[0-9a-zA-Z]{20,}'
# sk-ant-, sk-proj-: the dashes also occur in words such as task-management-...,
# so this form needs a character before it that cannot belong to a word.
combined_pattern+='|(^|[^0-9a-zA-Z])sk-[0-9a-zA-Z_-]{20,}'
combined_pattern+='|((password|passwd|secret|api_key|apikey|access_token)[[:space:]]*[:=][[:space:]]*['"'"'""]?[A-Za-z0-9/+=_-]{16,})'

# Not a pipe: grep -q stops at the first match, and on a long prompt the writer
# then dies of SIGPIPE, which pipefail turns into "no match".
if grep -qE "$combined_pattern" <<< "$prompt"; then
  match=$(grep -m 1 -oE "$combined_pattern" <<< "$prompt")
  match="${match%%$'\n'*}"
  if [[ "$match" == ?sk-* ]]; then match="${match:1}"; fi
  masked="${match:0:8}..."
  echo "[codex prompt-guard] Blocked: detected potential secret (${masked})." >&2
  jq -n '{
    decision: "block",
    reason: "Remove the secret from your prompt and retry."
  }'
  exit 0
fi

exit 0
