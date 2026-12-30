#!/usr/bin/env bash
# Read-only staged-diff sensitive information scan for Codex commit workflow.

set -euo pipefail

# Site-local internal patterns (hostnames/emails) are kept out of this public
# repo. If present, sensitive-patterns.local (gitignored) defines:
#   INTERNAL_HOSTNAME_RE, INTERNAL_EMAIL_RE   (ERE fragments for grep -Eo)
# Without it the internal-hostname/email checks are skipped; the token, key,
# private-key, and ticket checks always run. See sensitive-patterns.local.example.
INTERNAL_HOSTNAME_RE=""
INTERNAL_EMAIL_RE=""
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [[ -f "$SCRIPT_DIR/sensitive-patterns.local" ]]; then
  # shellcheck source=/dev/null
  source "$SCRIPT_DIR/sensitive-patterns.local"
fi

if ! git rev-parse --git-dir >/dev/null 2>&1; then
  echo "FAIL SensitiveInfo: not inside a git repository"
  exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# Without rename detection each raw record has one destination path.
if ! git diff --cached --raw --no-abbrev --no-renames --diff-filter=AMT -z >"$tmp/index"; then
  echo "FAIL SensitiveInfo: git diff could not list staged files"
  exit 1
fi

if [[ ! -s "$tmp/index" ]]; then
  echo "PASS SensitiveInfo: no staged files"
  exit 0
fi

fail_count=0
warn_count=0

mask() {
  local value="$1"
  local len=${#value}
  if (( len <= 12 )); then
    printf '%s' "$value"
  else
    printf '%s...%s' "${value:0:6}" "${value:$((len - 4)):4}"
  fi
}

report_fail() {
  local file="$1"
  local kind="$2"
  local match="$3"
  printf 'FAIL SensitiveInfo: %s: %s (%s)\n' "$file" "$kind" "$(mask "$match")"
  fail_count=$((fail_count + 1))
}

report_warn() {
  local file="$1"
  local kind="$2"
  local match="$3"
  printf 'WARN SensitiveInfo: %s: %s (%s)\n' "$file" "$kind" "$(mask "$match")"
  warn_count=$((warn_count + 1))
}

scan_text() {
  local file="$1"
  local text="$2"
  local match

  if [[ -n "$INTERNAL_HOSTNAME_RE" ]]; then
    match=$(printf '%s\n' "$text" | grep -Eo "$INTERNAL_HOSTNAME_RE" | head -1 || true)
    [[ -z "$match" ]] || report_fail "$file" "internal hostname" "$match"
  fi

  if [[ -n "$INTERNAL_EMAIL_RE" ]]; then
    match=$(printf '%s\n' "$text" | grep -Eo "$INTERNAL_EMAIL_RE" | head -1 || true)
    [[ -z "$match" ]] || report_fail "$file" "internal email" "$match"
  fi

  # Require a boundary for extended keys to avoid matching the end of "task-".
  match=$(printf '%s\n' "$text" | grep -Eo 'AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|gh[pousr]_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{22,}|xox[baprs]-[0-9A-Za-z-]{10,}|sk-[0-9a-zA-Z]{20,}|(^|[^0-9a-zA-Z])sk-[0-9a-zA-Z_-]{20,}' | head -1 || true)
  [[ "$match" != ?sk-* ]] || match=${match:1}
  [[ -z "$match" ]] || report_fail "$file" "token-like secret" "$match"

  match=$(printf '%s\n' "$text" | grep -Eo -- '-----BEGIN (RSA |DSA |EC |OPENSSH |PGP )?PRIVATE KEY-----' | head -1 || true)
  [[ -z "$match" ]] || report_fail "$file" "private key block" "$match"
}

scan_tickets() {
  local file="$1"
  local text="$2"
  local match

  # Filter exact algorithm and encoding names before selecting a ticket.
  match=$(printf '%s\n' "$text" | grep -Eo '\b[A-Z][A-Z0-9]+-[0-9]{2,}\b' | grep -Exv 'SHA-256|UTF-(16|32)' | head -1 || true)
  [[ -z "$match" ]] || report_warn "$file" "ticket-like identifier" "$match"
}

count=0
while IFS= read -r -d '' header; do
  IFS=' ' read -r old_mode mode old_blob blob status <<<"$header"
  old_mode=${old_mode#:}
  IFS= read -r -d '' file
  count=$((count + 1))
  scan_text "$file" "$file"
  # A ticket that was already committed is not this commit's to report.
  [[ "$status" != A ]] || scan_tickets "$file" "$file"
  [[ "$mode" != 160000 ]] || continue # A gitlink points to a commit in another repository.

  # grep -q can close a pipe early and make a successful git show fail with SIGPIPE.
  if ! git show "$blob" >"$tmp/blob"; then
    echo "FAIL SensitiveInfo: git show could not read $file"
    exit 1
  fi
  if LC_ALL=C grep -Iq . "$tmp/blob"; then
    content=$(cat "$tmp/blob")
    scan_text "$file" "$content"
    if [[ "$status" != A && "$old_mode" != 160000 ]]; then
      if ! git diff --text --no-ext-diff --no-textconv --no-color -U0 "$old_blob" "$blob" >"$tmp/diff"; then
        echo "FAIL SensitiveInfo: git diff could not compare $file"
        exit 1
      fi
      content=$(LC_ALL=C sed -n '/^@@/,$ s/^+//p' "$tmp/diff")
    fi
    scan_tickets "$file" "$content"
  elif [[ $? -ne 1 ]]; then
    echo "FAIL SensitiveInfo: could not check the file type of $file"
    exit 1
  fi
done <"$tmp/index"

if (( fail_count > 0 )); then
  echo "FAIL SensitiveInfo: ${fail_count} fail, ${warn_count} warn"
  exit 1
fi

if (( warn_count > 0 )); then
  echo "WARN SensitiveInfo: 0 fail, ${warn_count} warn"
  exit 2
fi

echo "PASS SensitiveInfo: $count staged file(s) scanned"
