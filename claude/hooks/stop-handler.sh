#!/usr/bin/env bash
# Stop hook: final quality gate + notification (unified handler)
# Formats modified files and runs this repo's own test suites before allowing
# completion. No type checker runs here: that belongs to each project and to
# the language skills.
# exit 2 = block stop (Claude continues working), exit 0 = allow stop
#
# Flow:
#   1. Check for modified files (unstaged + staged + untracked)
#   2. Auto-format those this session edited, then the suites the changed paths select, with a budget,
#      unless this exact tree state already passed
#   3. If a suite fails + retries < 2 → exit 2 (block, no notification)
#   4. If pass or retries exhausted → notify + exit 0

MAX_RETRIES=2
SUITE_TIMEOUT=300
SUITE_DEADLINE=$((SECONDS + SUITE_TIMEOUT))
HOOK_DIR="$(cd "$(dirname "$0")" && pwd)"

source "$HOOK_DIR/lib/detect-project.sh"

INPUT=$(cat)

# Extract session_id for retry counter (fallback to PPID if unavailable)
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // empty' 2>/dev/null)
SESSION_ID="${SESSION_ID//[^a-zA-Z0-9_-]/}"
[[ -z "$SESSION_ID" ]] && SESSION_ID="$PPID"
COUNTER_FILE="/tmp/claude-final-gate-${SESSION_ID}"

# Files this session edited since its last Stop, recorded by
# post-edit-pipeline.sh. Taken once: another session may change them later.
EDITED_LIST="/tmp/claude-edited-files-${SESSION_ID}"
EDITED_FILES=$(cat "$EDITED_LIST" 2>/dev/null)
rm -f "$EDITED_LIST"

# --- Helper: run existing notify.sh and exit ---
run_notify_and_exit() {
  rm -f "$TMPOUT" 2>/dev/null
  "$HOOK_DIR/notify.sh" stop <<< "$INPUT"
  exit 0
}

# --- Helper: a gate stage failed — block with retry budget, then let through ---
# Reads $TMPOUT for the failure output. $1 is the label shown to Claude.
# Everything goes to stderr: a Stop hook that exits 2 reaches Claude through
# stderr alone (stdout left it with "No stderr output"), as codex/hooks/stop-gate.sh.
fail_gate() {
  local label="$1" count=0
  if [[ -f "$COUNTER_FILE" ]]; then
    count=$(cat "$COUNTER_FILE" 2>/dev/null)
    [[ -z "$count" ]] && count=0
  fi

  if (( count >= MAX_RETRIES )); then
    echo "[final-gate] ${label} failed after ${MAX_RETRIES} retries. Allowing stop." >&2
    head -10 "$TMPOUT" >&2 2>/dev/null
    rm -f "$COUNTER_FILE"
    run_notify_and_exit
  fi

  echo $(( count + 1 )) > "$COUNTER_FILE"
  echo "[final-gate] ${label} failed (attempt $(( count + 1 ))/${MAX_RETRIES}). Fix and retry." >&2
  head -20 "$TMPOUT" >&2 2>/dev/null
  rm -f "$TMPOUT" 2>/dev/null
  exit 2
}

# --- Check for modified files ---
PROJECT_ROOT=$(detect_project_root)
if [[ -z "$PROJECT_ROOT" ]]; then
  run_notify_and_exit
fi

cd "$PROJECT_ROOT" || run_notify_and_exit

# Keep Unicode filenames literal so file checks, formatters and suite triggers see real paths.
TRACKED_FILES=$(git -c core.quotePath=false diff --name-only 2>/dev/null; git -c core.quotePath=false diff --cached --name-only 2>/dev/null)
CHANGED_FILES=$(printf '%s\n' "$TRACKED_FILES"; git -c core.quotePath=false ls-files --others --exclude-standard 2>/dev/null)
if [[ -z "$CHANGED_FILES" ]]; then
  # No modified files — read-only session, skip gate
  rm -f "$COUNTER_FILE"
  run_notify_and_exit
fi

# Dedup (unstaged and staged lists can overlap)
CHANGED_FILES=$(echo "$CHANGED_FILES" | sort -u)
TRACKED_FILES=$(printf '%s\n' "$TRACKED_FILES" | sort -u)

# --- Stage 0: Auto-format modified files (covers post-edit-pipeline debounce gaps) ---
# Only tracked changes this session edited may be auto-formatted: the working
# tree also holds the user's and other sessions' edits. Untracked files select
# suites only.
FORMATTED=0
while IFS= read -r file; do
  (( SECONDS < SUITE_DEADLINE )) || break
  [[ -z "$file" ]] && continue
  [[ -f "$file" ]] || continue
  grep -qxF -- "$(physical_path "$file")" <<< "$EDITED_FILES" || continue
  detect_formatter "$file" "$PROJECT_ROOT"
  [[ -z "$FMT_CMD" ]] && continue
  BEFORE=$(file_checksum "$file")
  portable_timeout 5 bash -c "$FMT_CMD \"\$1\"" _ "$file" &>/dev/null
  AFTER=$(file_checksum "$file")
  [[ -n "$BEFORE" && "$BEFORE" != "$AFTER" ]] && FORMATTED=$((FORMATTED + 1))
done <<< "$TRACKED_FILES"
(( FORMATTED > 0 )) && echo "[final-gate] auto-formatted ${FORMATTED} file(s)"

TMPOUT="/tmp/claude-final-gate-output-${SESSION_ID}"

# --- Skip suites for a tree state that already passed ---
# The changed set is the whole working tree, so another session's uncommitted
# edits select the same suites on every Stop (ai/lib alone is ~80s). The key
# covers what selects the suites (the path list, read before keying so another
# session's edit can fall between, and which runners are on PATH), HEAD, the
# unstaged and staged diffs apart and every untracked file's content, so any
# edit by any session runs the suites again. Gitignored inputs such as
# node_modules and runner versions are not keyed. Computed after formatting,
# which may change files, and only in ~/.config, the one root with suites.
tree_key() {
  local untracked runner
  printf '%s\n' "$CHANGED_FILES"
  for runner in node go claude nvim; do printf '%s=%s\n' "$runner" "$(command -v "$runner")"; done
  git rev-parse HEAD || return
  git diff --binary || return
  git diff --cached --binary || return
  untracked=$(git -c core.quotePath=false ls-files --others --exclude-standard) || return
  printf '%s\n' "$untracked"
  [[ -z "$untracked" ]] || git hash-object --stdin-paths <<< "$untracked"
}
current_key() { (set -o pipefail; tree_key 2>/dev/null | git hash-object --stdin); }
TREE_KEY=""
if [[ "$PROJECT_ROOT" -ef "$HOME/.config" ]]; then
  PASS_FILE=$(git rev-parse --git-path claude-final-gate-pass 2>/dev/null)
  TREE_KEY=$(current_key) || TREE_KEY=""
  if [[ -n "$TREE_KEY" && -f "$PASS_FILE" && "$(cat "$PASS_FILE" 2>/dev/null)" == "$TREE_KEY" ]]; then
    echo "[final-gate] suites skipped: this tree state already passed"
    rm -f "$COUNTER_FILE"
    run_notify_and_exit
  fi
fi

# --- Helper: run one suite from a subdirectory, failing the gate on nonzero ---
run_suite() {
  local label="$1" dir="$2"; shift 2
  local remaining=$((SUITE_DEADLINE - SECONDS))
  if (( remaining <= 0 )); then
    echo "shared suite budget exhausted" > "$TMPOUT"
    fail_gate "$label"
  fi
  ( cd "$PROJECT_ROOT/$dir" 2>/dev/null && portable_timeout "$remaining" "$@" ) > "$TMPOUT" 2>&1 \
    || fail_gate "$label"
}

# --- Stage 1: This repo's own test suites, selected by changed path ---
# The suites exist but were wired to nothing, so a change could ship them red —
# that is how a rule asserted verbatim by ai/lib/*.test.mjs got deleted. Each
# trigger is scoped so untouched areas cost nothing (pm-roadmap alone is ~50s).
# -ef compares the directory itself, including Git's C:/ and MSYS's /c/ paths.
if [[ "$PROJECT_ROOT" -ef "$HOME/.config" ]] && command -v node &>/dev/null; then
  # Instruction files are asserted by string match, and a doc-only change
  # reaches no type checker at all.
  if grep -qE '^(ai|claude|codex)/.*\.(md|sh)$' <<< "$CHANGED_FILES"; then
    run_suite "contract tests" . \
      node --test ai/lib/session-routing-consumers.test.mjs ai/lib/inject-context-hooks.test.mjs
  fi
  # Shared engine: every .mjs consumer, not just the contract pair.
  if grep -qE '^ai/lib/' <<< "$CHANGED_FILES"; then
    run_suite "ai/lib suite" . bash -c 'node --test ai/lib/*.test.mjs'
  elif grep -qE '^ai/skills/project-bootstrap/assets/' <<< "$CHANGED_FILES"; then
    run_suite "project-bootstrap tests" . bash -c 'node --test ai/lib/project-bootstrap*.test.mjs'
  fi
  if grep -qE '^ai/skills/pm-roadmap/' <<< "$CHANGED_FILES"; then
    run_suite "pm-roadmap tests" ai/skills/pm-roadmap npm test --silent
  fi
  if grep -qE '^ai/skills/pm-context/' <<< "$CHANGED_FILES"; then
    run_suite "pm-context tests" ai/skills/pm-context npm test --silent
  fi
  if grep -qE '^ai/skills/product-craft/scripts/' <<< "$CHANGED_FILES"; then
    run_suite "product-craft script tests" . bash -c 'shopt -s failglob; node --test ai/skills/product-craft/scripts/*.test.mjs'
  fi
  if grep -qE '^ai/skills/korean-wording/' <<< "$CHANGED_FILES"; then
    run_suite "korean-wording tests" . node --test ai/skills/korean-wording/check.test.mjs
  fi
  # Any .md under the tiers too: TestRepoFrontmatterParses is the only strict
  # YAML parse memory, rule and agent frontmatter gets. Mods, because
  # TestSkillNamesLeaveModCommandsFree reads the commands they register.
  # -count=1: these tests read files outside their Go module, which the test
  # cache does not track, so a cached pass would hide a new failure.
  if grep -qE '^ai/skills/config-audit/|^claude/mods/|^(ai|claude|codex)/.*\.md$' <<< "$CHANGED_FILES" && command -v go &>/dev/null; then
    run_suite "config-audit go tests" ai/skills/config-audit/scripts go test -count=1 ./...
  fi
  # Mods are .ts/.tsx, so neither the instruction trigger above nor any type
  # checker below sees them: five commits in a row changed graph.tsx alone and
  # ran no suite at all. `claude plugin test` is the only runner for them.
  if grep -qE '^claude/mods/' <<< "$CHANGED_FILES" && command -v claude &>/dev/null; then
    # Absolute glob: this hook's cwd is not guaranteed to be the project root,
    # and run_suite cds on its own.
    for mod in "$PROJECT_ROOT"/claude/mods/*/; do
      [ -f "${mod}.claude-plugin/plugin.json" ] || continue
      name=$(basename "$mod")
      run_suite "mod $name tests" . claude plugin test "claude/mods/$name"
    done
  fi
  # Same gap on the Lua side: nvim/README.md documents the command and nothing
  # ran it. -u NONE keeps it off the user's plugins, as the README's form does.
  if grep -qE '^nvim/' <<< "$CHANGED_FILES" && command -v nvim &>/dev/null; then
    run_suite "inline_review spec" . \
      nvim --headless -u NONE --cmd "set rtp^=nvim" -l nvim/tests/inline_review_spec.lua
  fi
fi

# All stages passed — remember this tree state, clean up counter, notify, allow stop.
# Another session can edit the tree while the suites run, so record only when
# it still matches the state keyed before them.
if [[ -n "$TREE_KEY" && -n "$PASS_FILE" && "$(current_key)" == "$TREE_KEY" ]]; then
  { printf '%s\n' "$TREE_KEY" > "$PASS_FILE"; } 2>/dev/null
fi
rm -f "$COUNTER_FILE"
run_notify_and_exit
