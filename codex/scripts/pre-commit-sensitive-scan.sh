#!/usr/bin/env bash
# No arguments: check every staged change. For review, name the source and paths
# from the repository root: --index, --worktree or --commit REV, then FILE...

set -euo pipefail

# Site-local internal patterns are kept out of this public repo. If present,
# sensitive-patterns.local (gitignored) defines any of:
#   INTERNAL_HOSTNAME_RE, INTERNAL_EMAIL_RE, INTERNAL_TICKET_RE   (ERE for grep -Eo)
# Without it those checks are skipped; the token and private-key checks always
# run. See sensitive-patterns.local.example.
INTERNAL_HOSTNAME_RE=""
INTERNAL_EMAIL_RE=""
INTERNAL_TICKET_RE=""
patterns="$(cd "$(dirname "$0")" && pwd)/sensitive-patterns.local"
# A linked worktree holds no ignored files, so its commits use the main checkout's.
# A hook runs with GIT_DIR set, which would answer for the repository being committed.
if [[ ! -f "$patterns" ]] && common=$(env -u GIT_DIR git -C "$(dirname "$0")" rev-parse --path-format=absolute --git-common-dir 2>/dev/null); then
  patterns="$(dirname "$common")/codex/scripts/sensitive-patterns.local"
fi
if [[ -f "$patterns" ]]; then
  # shellcheck source=/dev/null
  source "$patterns"
fi

if ! git rev-parse --git-dir >/dev/null 2>&1; then
  echo "FAIL SensitiveInfo: not inside a git repository"
  exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fail_count=0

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

  if [[ -n "$INTERNAL_TICKET_RE" ]]; then
    match=$(printf '%s\n' "$text" | grep -Eo "$INTERNAL_TICKET_RE" | head -1 || true)
    [[ -z "$match" ]] || report_fail "$file" "internal ticket" "$match"
  fi

  # Require a boundary for extended keys to avoid matching the end of "task-".
  match=$(printf '%s\n' "$text" | grep -Eo 'AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|gh[pousr]_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{22,}|xox[baprs]-[0-9A-Za-z-]{10,}|AIza[0-9A-Za-z_-]{35}|sk-[0-9a-zA-Z]{20,}|(^|[^0-9a-zA-Z])sk-[0-9a-zA-Z_-]{20,}' | head -1 || true)
  [[ "$match" != ?sk-* ]] || match=${match:1}
  [[ -z "$match" ]] || report_fail "$file" "token-like secret" "$match"

  match=$(printf '%s\n' "$text" | grep -Eo -- '-----BEGIN (RSA |DSA |EC |OPENSSH |PGP )?PRIVATE KEY-----' | head -1 || true)
  [[ -z "$match" ]] || report_fail "$file" "private key block" "$match"
}

# A worktree symlink contributes its target name, never the target's contents.
read_worktree() {
  local file="$1" parent="$1"
  while [[ "$parent" == */* ]]; do
    parent=${parent%/*}
    [[ ! -L "$parent" ]] || return 1
  done
  if [[ -L "$file" ]]; then
    readlink "./$file"
  else
    [[ -f "$file" ]] && cat "./$file"
  fi
}

scan_file() {
  local file="$1" content
  shift
  count=$((count + 1))
  scan_text "$file" "$file"
  (( $# )) || return 0 # A gitlink has a path but no blob in this repository.

  # grep -q can close a pipe early and make a successful reader fail with SIGPIPE.
  if ! "$@" >"$tmp/blob"; then
    if [[ "$source" == staged ]]; then
      echo "FAIL SensitiveInfo: git show could not read $file"
    else
      echo "FAIL SensitiveInfo: could not read $source version of $file"
    fi
    exit 1
  fi
  if LC_ALL=C grep -Iq . "$tmp/blob"; then
    content=$(cat "$tmp/blob")
    scan_text "$file" "$content"
  elif [[ $? -ne 1 ]]; then
    echo "FAIL SensitiveInfo: could not check the file type of $file"
    exit 1
  elif [[ "$source" != staged && -s "$tmp/blob" ]]; then
    echo "SKIP SensitiveInfo: binary or blank content of $file"
  fi
}

count=0
if (( $# )); then
  if ! root=$(git rev-parse --show-toplevel) || ! cd "$root"; then
    echo "FAIL SensitiveInfo: could not enter the working tree"
    exit 1
  fi
  case "$1" in
    --index) source=index ;;
    --worktree) source=worktree ;;
    --commit)
      if (( $# < 2 )) || ! source=$(git rev-parse --verify --end-of-options "$2^{commit}"); then
        echo "FAIL SensitiveInfo: unknown commit"
        exit 1
      fi
      shift ;;
    *) echo "FAIL SensitiveInfo: expected --index, --worktree or --commit REV"; exit 1 ;;
  esac
  shift
  if (( ! $# )); then
    echo "FAIL SensitiveInfo: no review paths"
    exit 1
  fi
  for file in "$@"; do
    case "/$file/" in
      *//*|*/../*|*/./*) echo "FAIL SensitiveInfo: expected a repository-relative path"; exit 1 ;;
    esac
    if [[ "$OSTYPE" == msys* && ( "$file" == *\\* || "$file" == ?:* ) ]]; then
      echo "FAIL SensitiveInfo: expected a repository-relative Git path"
      exit 1
    fi
    case "$source" in
      index) scan_file "$file" git cat-file blob ":0:$file" ;;
      worktree) scan_file "$file" read_worktree "$file" ;;
      *) scan_file "$file" git cat-file blob "$source:$file" ;;
    esac
  done
else
  source=staged
  # Without rename detection each raw record has one destination path.
  if ! git diff --cached --raw --no-abbrev --no-renames --diff-filter=AMT -z >"$tmp/index"; then
    echo "FAIL SensitiveInfo: git diff could not list staged files"
    exit 1
  fi

  if [[ ! -s "$tmp/index" ]]; then
    echo "PASS SensitiveInfo: no staged files"
    exit 0
  fi

  while IFS= read -r -d '' header; do
    IFS=' ' read -r _ mode _ blob _ <<<"$header"
    IFS= read -r -d '' file
    if [[ "$mode" == 160000 ]]; then
      scan_file "$file"
    else
      scan_file "$file" git show "$blob"
    fi
  done <"$tmp/index"
fi

if (( fail_count > 0 )); then
  echo "FAIL SensitiveInfo: ${fail_count} fail"
  exit 1
fi

echo "PASS SensitiveInfo: $count $source file(s) scanned"
