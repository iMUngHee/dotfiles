#!/usr/bin/env bash
# Picks and runs the test suites of this repository that a change can break.
# The Stop hooks of both tools and the pre-commit hook call it, so the choice is
# made in one place: a test runs when it changes itself, when a file of its skill
# or mod changes, or when the table below connects it to the file.
#
# Paths come one per line on stdin:
#   list     print the suites for these repo-relative paths
#   run      run those suites in the checkout this script is in
#   session  run the suites for these absolute paths, each in its own checkout;
#            files of other repositories and files equal to HEAD are left out
#   commit   run the suites for the staged changes on the staged content
#
# A run prints PASSED, FAILED or SKIPPED (with the reason) for each suite and
# exits 1 when one failed. A commit also needs every suite to have run: there a
# skipped one fails, so that a missing tool cannot pass for a green result.
#
# REPO_SUITES_RETRY=1 gives a failed suite a second try, for machines slower than
# the time limits that the scripts have for a user. A suite that then passes is
# PASSED, and a FLAKY line names each test that needed it.
set -o pipefail
# Paths and globs below must stay as written.
set -f

ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"

# <suite>... <- <glob>...   A `*` also matches `/`. Suites are test files, or
# <runner>:<path> (see run_suites). Rows for one suite may repeat.
# repo-suites.test.mjs fails when a script selects no suite, when a test names a
# file that does not select it, and when a row names something that is gone.
table() {
  cat <<'TABLE'
ai/evals/grade.test.mjs <- ai/evals/*
ai/lib/tests/ask.test.mjs <- ai/lib/ask.sh claude/skills/claude-ask-codex/SKILL.md codex/skills/codex-ask-claude/SKILL.md
ai/lib/tests/owner-lock.test.mjs <- ai/lib/owner-lock.mjs
ai/lib/tests/publish-guard.test.mjs <- ai/lib/publish-guard.sh ai/lib/publish-guard.mjs ai/lib/publish-rules.txt ai/lib/shell-commands.mjs codex/hooks/publish-guard.sh
ai/lib/tests/session-binding-lifecycle.test.mjs <- ai/lib/owner-lock.mjs ai/lib/worktree.mjs ai/skills/backlog/* ai/skills/design/SKILL.md
ai/lib/tests/session-routing-consumers.test.mjs <- ai/lib/owner-lock.mjs ai/lib/worktree.mjs ai/guardrails.md ai/skills/*/SKILL.md
ai/lib/tests/session-routing-consumers.test.mjs <- claude/CLAUDE.md claude/README.md claude/agents/pre-commit-verifier.md claude/extensions/statusline.sh claude/rules/claude-subagent-trust.md claude/mods/pm-band/hooks/register.tsx codex/DEVGUARD.md codex/README.md
ai/lib/tests/worktree.test.mjs <- ai/lib/owner-lock.mjs ai/lib/worktree.mjs ai/skills/backlog/src/*.ts ai/skills/backlog/package.json
ai/scripts/tests/bootstrap-backup.test.mjs <- ai/scripts/bootstrap.sh ai/lib/verify-no-residual-tokens.sh
ai/scripts/tests/bootstrap-deploy.test.mjs <- claude/scripts/bootstrap.sh codex/scripts/bootstrap.sh codex/config.toml.template
ai/scripts/tests/harness-stats.test.mjs <- ai/scripts/harness-stats.mjs ai/scripts/vendor.manifest
ai/scripts/tests/sync-back-manifest.test.mjs <- claude/scripts/sync-back.sh ai/AGENTS.manifest
ai/scripts/tests/sync-back-settings.test.mjs <- claude/scripts/sync-back.sh ai/scripts/sync-back.sh githooks/pre-commit
ai/scripts/tests/vendor.test.mjs <- ai/scripts/vendor.sh ai/scripts/vendor.manifest
ai/skills/design/commands.test.mjs <- ai/lib/owner-lock.mjs ai/lib/worktree.mjs ai/skills/backlog/src/*.ts ai/skills/retro/SKILL.md
ai/skills/product-craft/scripts/fixtures/measure/browser.test.mjs <- ai/skills/browser/scripts/selection.js ai/skills/product-craft/scripts/measure-dom.js ai/skills/product-craft/scripts/fixtures/measure/*
ai/skills/project-bootstrap/tests/growth.test.mjs <- ai/skills/design/SKILL.md ai/skills/retro/SKILL.md
ai/skills/video/render.test.mjs <- ai/skills/browser/scripts/devtools.js ai/skills/browser/scripts/selection.js ai/scripts/vendor.manifest
ai/tests/agent-definitions.test.mjs <- claude/agents/*.md codex/scripts/pre-commit-sensitive-scan.sh
ai/tests/always-read.test.mjs <- AGENTS.md ai/AGENTS.manifest ai/PERSONAL.md ai/guardrails.md ai/rules/*.md ai/skills/*/SKILL.md claude/CLAUDE.md claude/rules/* claude/skills/*/SKILL.md codex/DEVGUARD.md codex/skills/*/SKILL.md
ai/tests/bash-3.test.mjs <- *.sh githooks/* ai/skills/backlog/pm ai/skills/project-bootstrap/assets/pre-push
ai/tests/detect-project.test.mjs <- claude/hooks/lib/detect-project.sh codex/hooks/lib/detect-project.sh
ai/tests/git-filter-machine-local.test.mjs <- lib/git-filter-machine-local.sh
ai/tests/git-hooks.test.mjs <- githooks/* ai/lib/repo-suites.sh codex/scripts/pre-commit-sensitive-scan.sh
ai/tests/inject-context-hooks.test.mjs <- claude/hooks/inject-context.sh claude/hooks/prompt-guard.sh claude/settings.json claude/CLAUDE.md
ai/tests/inject-context-hooks.test.mjs <- codex/hooks/inject-context.sh codex/hooks/prompt-guard.sh codex/hooks/run-bash-hook.ps1 codex/config.toml.template
ai/tests/inject-context-hooks.test.mjs <- ai/lib/owner-lock.mjs ai/lib/worktree.mjs
ai/tests/raw-tool-input-hooks.test.mjs <- ai/lib/protect-files.sh ai/lib/check-protection.sh
ai/tests/raw-tool-input-hooks.test.mjs <- claude/hooks/protect-files.sh claude/hooks/post-edit-pipeline.sh claude/hooks/lib/detect-project.sh
ai/tests/raw-tool-input-hooks.test.mjs <- codex/hooks/protect-files.sh codex/hooks/post-edit-pipeline.sh codex/hooks/lib/detect-project.sh codex/config.toml.template
ai/tests/shell-env.test.mjs <- lib/shell-env.sh zsh/.zshenv
ai/tests/stop-hooks.test.mjs <- ai/lib/repo-suites.sh claude/hooks/stop-handler.sh claude/hooks/post-edit-pipeline.sh claude/hooks/lib/detect-project.sh claude/settings.json
ai/tests/stop-hooks.test.mjs <- codex/hooks/stop-gate.sh codex/hooks/post-edit-pipeline.sh codex/hooks/lib/detect-project.sh codex/config.toml.template
codex/hooks/pager-session-name.test.mjs <- codex/hooks/pager-session-name.mjs codex/hooks/pager-hook.sh codex/config.toml.template
codex/scripts/pre-commit-sensitive-scan.test.mjs <- codex/scripts/pre-commit-sensitive-scan.sh
go:ai/tests/frontmatter <- ai/tests/frontmatter/* claude/mods/* ai/*.md claude/*.md codex/*.md
npm:ai/skills/backlog <- ai/skills/backlog/* ai/lib/owner-lock.mjs ai/lib/worktree.mjs
npm:ai/skills/product-craft <- ai/skills/product-craft/package*.json ai/skills/product-craft/scripts/board* ai/skills/product-craft/scripts/deps-tests/* ai/skills/product-craft/references/*
nvim:nvim/tests/file_ref_spec.lua <- nvim/*
nvim:nvim/tests/image_view_spec.lua <- nvim/*
nvim:nvim/tests/no_trace_spec.lua <- nvim/*
TABLE
}

# Suites for the repo-relative paths on stdin, those this checkout has.
list_suites() {
  local -a paths=()
  local path suites suite globs glob
  while IFS= read -r path; do
    [[ -n "$path" ]] && paths+=("$path")
  done
  (( ${#paths[@]} )) || return 0
  {
    for path in "${paths[@]}"; do
      # The test of the table below finds a script that selects no suite.
      [[ "$path" =~ ^(ai|claude|codex|githooks|lib)/ && "$path" != *.md ]] && printf '%s\n' ai/lib/tests/repo-suites.test.mjs
      # npm runs the tests under deps-tests/: they need installed packages.
      [[ "$path" == *.test.mjs && "$path" != */deps-tests/* ]] && printf '%s\n' "$path"
      if [[ "$path" =~ ^((ai|claude|codex)/skills/[^/]+)/ && -d "$ROOT/${BASH_REMATCH[1]}" ]]; then
        (cd "$ROOT" && find "${BASH_REMATCH[1]}" \
          \( -name node_modules -o -name deps-tests -o -name fixtures \) -prune -o -name '*.test.mjs' -print) || exit
      elif [[ "$path" =~ ^claude/mods/[^/]+/ ]]; then
        printf 'plugin:%s\n' "${BASH_REMATCH[0]%/}"
      fi
    done
    while IFS= read -r path; do
      suites="${path%% <- *}" globs="${path#* <- }"
      for glob in $globs; do
        for path in "${paths[@]}"; do
          # shellcheck disable=SC2053 # the right side is a pattern
          [[ "$path" == $glob ]] || continue
          # shellcheck disable=SC2086 # suite names never contain spaces
          printf '%s\n' $suites
          continue 3
        done
      done
    done < <(table)
  } | LC_ALL=C sort -u | while IFS= read -r suite; do
    if [[ -e "$ROOT/${suite#*:}" ]]; then printf '%s\n' "$suite"; fi
  done
}

# Makes the folder $TEMP, removed however the script ends: a Stop hook stops a
# run that takes too long.
make_temp() {
  TEMP=$(mktemp -d "${TMPDIR:-/tmp}/repo-suites.XXXXXX") || return
  trap remove_temp EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP
}
remove_temp() {
  [[ -d "$TEMP/checkout" ]] && git -C "$ROOT" worktree remove --force "$TEMP/checkout"
  rm -rf "$TEMP"
}

FAILED=0
# Read once: a suite that tests this script starts from its defaults.
REQUIRE_ALL=${REPO_SUITES_REQUIRE_ALL:-}
RETRY=${REPO_SUITES_RETRY:-}
unset REPO_SUITES_REQUIRE_ALL REPO_SUITES_RETRY
# skip <label> <what is missing>
skip() {
  printf 'SKIPPED %s: %s\n' "$1" "$2"
  if [[ -n "$REQUIRE_ALL" ]]; then FAILED=1; fi
}

# A successful process may have discovered nothing or skipped every test.
# Node even counts the file itself as a pass when it registered no tests.
ran_tests() {
  case "$1" in
    node_tests|npm)
      awk '
        { gsub(/\033\[[0-9;]*m/, "") }
        /^(✔ |ok [0-9]+ - ).*\.test\.(mjs|ts)( \([0-9.]+ms\))?[[:space:]]*$/ { files++ }
        /^(ℹ|#) pass [0-9]+[[:space:]]*$/ { passed = $3 }
        END { exit !(passed + 0 > files + 0) }
      ' ;;
    go) jq -Rne 'any(inputs | fromjson?; .Action == "pass" and .Test)' >/dev/null ;;
    claude) grep -Eq '^[[:space:]]*[1-9][0-9]* pass[[:space:]]*$' ;;
    nvim) grep -Eq '^ALL PASS \([1-9][0-9]*\)' ;;
    *) return 1 ;;
  esac
}

# attempt <dir> <command>...: runs it there and keeps what it printed.
attempt() {
  local dir="$1"
  shift
  (cd "$ROOT/$dir" && "$@") < /dev/null > "$TEMP/output" 2>&1 || return 1
  if ! ran_tests "$1" < "$TEMP/output"; then
    echo "No tests ran or the runner did not report a passing test." >> "$TEMP/output"
    return 1
  fi
}

# Keep the end of a diagnostic without hiding how much preceded it.
last_lines() {
  awk -v limit=40 '
    { lines[NR % limit] = $0 }
    END {
      if (NR > limit) print "TRUNCATED: showing last " limit " of " NR " lines"
      for (i = (NR > limit ? NR - limit : 0) + 1; i <= NR; i++) print lines[i % limit]
    }'
}

# reasons <mark> <runner>: the failures in the kept output, each name after the mark.
reasons() {
  local count
  if [[ "$2" == go ]]; then
    # Tests can interleave. Keep the output of failed tests by name, along
    # with package diagnostics and plain stderr, before applying the limit.
    jq -Rnj '
      [inputs | . as $line | try fromjson catch {Output: ($line + "\n")}] as $events |
      (reduce ($events[] | select(.Action == "fail" and .Test)) as $e
        ({}; .[$e.Package][$e.Test] = true)) as $failed |
      $events[] | select(.Test == null or $failed[.Package][.Test]) | .Output // empty
    ' "$TEMP/output" | last_lines
    return
  fi
  # Node lists the failures once more at the end, after every passing test.
  if grep -q 'failing tests:$' "$TEMP/output"; then
    sed -n '/failing tests:$/,$p' "$TEMP/output" > "$TEMP/failures"
    # Every name first, then an equal share of the lines for each: a long
    # failure must not hide the reasons of the others.
    grep '^✖ ' "$TEMP/failures" | tail -n +2 | sed "s/^✖/$1/"
    count=$(grep -c '^test at ' "$TEMP/failures")
    awk -v share=$(( 90 / (count ? count : 1) )) '
      /^test at / { n = 0 }
      n++ < (share < 9 ? 9 : share) && shown < 110 { print; shown++ }
      END { if (shown < NR) print "TRUNCATED: showing " shown " of " NR " lines of failure details" }
    ' "$TEMP/failures"
  else
    last_lines < "$TEMP/output"
  fi
}

# run_one <label> <dir> <command>...: runs it there and prints the result.
run_one() {
  local label="$1"
  shift
  if attempt "$@"; then
    printf 'PASSED %s\n' "$label"
    return
  fi
  if [[ -n "$RETRY" ]]; then
    cp "$TEMP/output" "$TEMP/first"
    if attempt "$@"; then
      printf 'PASSED %s\n' "$label"
      mv "$TEMP/first" "$TEMP/output"
      grep -q 'failing tests:$' "$TEMP/output" || printf 'FLAKY %s\n' "$label"
      reasons FLAKY "$2"
      return
    fi
  fi
  FAILED=1
  printf 'FAILED %s\n' "$label"
  reasons ✖ "$2"
}

# node_tests <state file> <argument>...
node_tests() {
  local state="$TEMP/$1"
  shift
  # A second try with the same state file runs only the tests that failed.
  if [[ -n "$RETRY" ]]; then set -- "--test-rerun-failures=$state" "$@"; fi
  node --test --test-reporter=spec "$@"
}

# Runs the suites on stdin.
run_suites() {
  local -a files=() browsers=() others=()
  local suite kind path
  while IFS= read -r suite; do
    case "$suite" in
      '') ;;
      *:*) others+=("$suite") ;;
      ai/skills/browser/tests/*|ai/skills/video/*|*/browser.test.mjs) browsers+=("$suite") ;;
      *) files+=("$suite") ;;
    esac
  done
  # A test started by another test run reports to that run instead of printing.
  unset NODE_TEST_CONTEXT
  if (( ${#files[@]} + ${#browsers[@]} )) && ! command -v node > /dev/null; then
    for suite in ${files[@]+"${files[@]}"} ${browsers[@]+"${browsers[@]}"}; do skip "$suite" "node is not on PATH"; done
  else
    if (( ${#files[@]} )); then run_one "${files[*]}" . node_tests files.json "${files[@]}"; fi
    # Each of these starts browsers. On a machine with few cores, two at a time
    # miss the time limits that the browser scripts have for a user.
    if (( ${#browsers[@]} )); then
      run_one "${browsers[*]}" . node_tests browsers.json --test-concurrency=1 "${browsers[@]}"
    fi
  fi
  (( ${#others[@]} )) || return 0
  for suite in "${others[@]}"; do
    kind="${suite%%:*}" path="${suite#*:}"
    case "$kind" in
      npm)
        if ! command -v npm > /dev/null; then
          skip "$suite" "npm is not on PATH"
        elif [[ ! -d "$ROOT/$path/node_modules" ]]; then
          skip "$suite" "run npm install in $path"
        else
          run_one "$suite" "$path" npm test --silent
        fi ;;
      go)
        # These tests read files outside their module, which Go's test cache
        # does not track; -count=1 keeps an old pass from standing in.
        if ! command -v go > /dev/null; then
          skip "$suite" "go is not on PATH"
        elif ! command -v jq > /dev/null; then
          skip "$suite" "jq is required to read Go test results"
        else
          run_one "$suite" "$path" go test -json -count=1 ./...
        fi ;;
      plugin)
        if command -v claude > /dev/null; then
          run_one "$suite" . claude plugin test "$path"
        else
          skip "$suite" "claude is not on PATH"
        fi ;;
      nvim)
        # -u NONE keeps the user's plugins out.
        if command -v nvim > /dev/null; then
          run_one "$suite" . nvim --headless -u NONE --cmd "set rtp^=nvim" -l "$path"
        else
          skip "$suite" "nvim is not on PATH"
        fi ;;
    esac
  done
}

common_dir() { git -C "$1" rev-parse --path-format=absolute --git-common-dir 2> /dev/null; }

# Only on failure. An edit outside the recorded set can also be this session's
# shell command. Overlap explains what to check, never who broke a test.
report_overlap() {
  local top="$1" paths="$2" script="$1/ai/lib/repo-suites.sh" entry others shared
  others=$(git -C "$top" status --porcelain=v1 -z --no-renames -uall |
    while IFS= read -r -d '' entry; do
      printf '%s\n' "${entry:3}"
    done | grep -Fvx -- "$paths") || return
  shared=$(bash "$script" list <<< "$others" |
    grep -Fxf <(bash "$script" list <<< "$paths")) || return
  sed "s/^/SHARED /" <<< "$shared"
  echo "SHARED coverage with changes outside the recorded edits; cause unknown. Check your changes in isolation before editing other files."
}

# Runs the suites for the absolute paths on stdin, checkout by checkout.
run_session() {
  local own file dir name top prefix state paths list="" tops="" status=0
  own=$(common_dir "$ROOT") || return 0
  while IFS= read -r file; do
    [[ -n "$file" ]] || continue
    # A deleted folder is looked up from the closest one that is left.
    dir=$(dirname "$file") name=$(basename "$file")
    while [[ ! -d "$dir" && "$dir" != "$(dirname "$dir")" ]]; do
      name="$(basename "$dir")/$name" dir=$(dirname "$dir")
    done
    [[ "$(common_dir "$dir")" -ef "$own" ]] || continue
    top=$(git -C "$dir" rev-parse --show-toplevel) || continue
    prefix=$(git -C "$dir" rev-parse --show-prefix) || continue
    # A file whose state git cannot tell counts as changed.
    if state=$(git -C "$top" --literal-pathspecs status --porcelain -- "$prefix$name") && [[ -z "$state" ]]; then
      continue
    fi
    list+="$top"$'\t'"$prefix$name"$'\n'
    [[ $'\n'"$tops" == *$'\n'"$top"$'\n'* ]] || tops+="$top"$'\n'
  done
  while IFS= read -r top; do
    [[ -n "$top" ]] || continue
    if [[ ! -f "$top/ai/lib/repo-suites.sh" ]]; then
      echo "SKIPPED $top: this checkout has no ai/lib/repo-suites.sh"
      continue
    fi
    paths=$(while IFS=$'\t' read -r dir name; do
      if [[ "$dir" == "$top" ]]; then printf '%s\n' "$name"; fi
    done <<< "$list")
    if ! bash "$top/ai/lib/repo-suites.sh" run <<< "$paths"; then
      status=1
      report_overlap "$top" "$paths"
    fi
  done <<< "$tops"
  return "$status"
}

# Tests the staged content in a checkout of its own, so that neither unstaged
# edits nor another session's files take part.
run_commit() {
  local paths index tree commit main dir
  paths=$(git -c core.quotePath=false diff --cached --name-only --no-renames) || return
  [[ -n "$paths" ]] || return 0
  make_temp || return
  # write-tree updates the index it reads, so it reads a copy.
  index=$(git rev-parse --git-path index) || return
  cp "$index" "$TEMP/index" || return
  tree=$(GIT_INDEX_FILE="$TEMP/index" git write-tree) || return
  # Git points a hook at the index being committed; the commands below must not
  # write to it.
  # shellcheck disable=SC2046 # variable names
  unset $(git rev-parse --local-env-vars)
  commit=$(git -C "$ROOT" -c user.name=repo-suites -c user.email=repo-suites@localhost \
    commit-tree "$tree" -p HEAD -m "staged content under test") || return
  # The machine's hooks stay out: they deploy or start this script again.
  git -C "$ROOT" -c core.hooksPath=/dev/null worktree add -q --detach "$TEMP/checkout" "$commit" || return
  # Installed packages are not tracked. Take them from this checkout, or from
  # the main one when this is a linked worktree without its own.
  main=$(dirname "$(common_dir "$ROOT")")
  while IFS= read -r dir; do
    dir=$(dirname "$dir")
    if [[ -d "$ROOT/$dir/node_modules" ]]; then
      ln -s "$ROOT/$dir/node_modules" "$TEMP/checkout/$dir/node_modules"
    elif [[ -d "$main/$dir/node_modules" ]]; then
      ln -s "$main/$dir/node_modules" "$TEMP/checkout/$dir/node_modules"
    fi
  done < <(git -C "$TEMP/checkout" ls-files '*/package.json')
  REPO_SUITES_REQUIRE_ALL=1 bash "$TEMP/checkout/ai/lib/repo-suites.sh" run <<< "$paths"
}

case "${1:-}" in
  list) list_suites ;;
  run)
    # A calling Git hook selects a repository; the tests make their own.
    # shellcheck disable=SC2046 # variable names
    unset $(git rev-parse --local-env-vars)
    make_temp || exit
    suites=$(list_suites) || { echo "FAILED to list the suites of this change"; exit 1; }
    run_suites <<< "$suites"
    exit "$FAILED" ;;
  session) run_session ;;
  commit) run_commit ;;
  *)
    echo "usage: repo-suites.sh list|run|session|commit" >&2
    exit 2 ;;
esac
