#!/bin/bash
# claude/scripts/sync-back.sh — pull repo-tracked keys back from
# ~/.claude/settings.json, drop the now-defunct memory classify prompt
# (memory directory location IS the classification under the 3-tier model),
# add AGENTS.manifest drift detection.
# --strict: fail on manifest drift instead of WARN.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ROOT_DIR="$(cd "$REPO_DIR/.." && pwd)"
AI_DIR="$ROOT_DIR/ai"
CLAUDE_DIR="$HOME/.claude"

STRICT=0
for arg in "$@"; do
    case "$arg" in
        --strict) STRICT=1 ;;
    esac
done

changed=false

# ── 1. settings.json — keep only repo-tracked keys ──
if [ -f "$CLAUDE_DIR/settings.json" ]; then
    # Name the runtime keys the filter below is about to drop, so a flag enabled
    # in a live session is a decision to make rather than a silent loss.
    # Keys the Windows deploy merges in from its own fragment are machine-local
    # by design, so they are tracked there, not missing here.
    win_fragment="$ROOT_DIR/windows/claude-settings.windows.json"
    [ -f "$win_fragment" ] || win_fragment=/dev/null
    untracked_env=$(jq -s -r \
        '((.[1].env // {} | keys) - (.[0].env // {} | keys) - (.[2].env // {} | keys))[]' \
        "$REPO_DIR/settings.json" "$CLAUDE_DIR/settings.json" "$win_fragment" | tr -d '\r')
    if [ -n "$untracked_env" ]; then
        echo "WARN: env keys in ~/.claude/settings.json are not tracked in the repo (not synced):"
        echo "$untracked_env" | sed 's/^/  /'
        echo "  add them to claude/settings.json by hand if they should persist"
    fi

    # The output goes through tr because jq on Windows opens stdout in text mode
    # and turns every newline into CRLF. This file is tracked and the pre-commit
    # hook runs this script, so without it a commit made on Windows rewrites
    # settings.json with line endings .gitattributes then normalises away again,
    # leaving a working copy that permanently differs from the index — which is
    # why git status there reported every tracked file modified while git diff
    # showed nothing. A raw CR cannot appear inside jq JSON output, which
    # escapes control characters, so dropping all of them is safe; on macOS and
    # Linux there are none to drop.
    # bootstrap.sh rewrites CLAUDE_CODE_PLUGIN_DIRS to `;` on Windows, where Claude
    # Code splits it there; the repo keeps `:` for macOS and Linux, so it is put
    # back before env is copied in.
    #
    # A repo entry missing from the deployed file is either new in the repo (not
    # deployed yet) or was deployed and then removed in the UI. bootstrap.sh's
    # record of what the repo contributed at the last deploy decides: recorded
    # means removed, so it is dropped; unrecorded means added, so it is kept
    # with the repo value. Without that, a new allow entry or env key vanished
    # from the commit that added it unless it had been deployed first. A missing
    # or unparsable record reads as empty, and so does any field that is not a
    # list, which keeps every undeployed entry.
    # Git state is not the reference on purpose: an entry added in the previous
    # commit is already in HEAD, so an amend would read it as removed.
    # The record is a third input file rather than an --argjson argument: on
    # Windows, Git Bash rewrites path-looking arguments for native programs such
    # as jq.exe, and permission entries are full of slashes.
    record="$CLAUDE_DIR/.settings-repo-managed.json"
    jq -e 'type == "object"' "$record" >/dev/null 2>&1 || record=/dev/null
    jq -s '
      .[0] as $repo |
      ((.[2] // {}) | with_entries(.value |= (if type == "array" then . else [] end))) as $was |
      ((.[2] // {}) | .hooks | if type == "object" then . else null end) as $was_hooks |
      # kept: deployed entries the repo tracks, in deployed order. added: repo
      # entries neither deployed nor recorded. Sorted only when something was
      # added, which is the order bootstrap deploys in, so nothing reflows.
      def keep($k):
        [(.permissions[$k] // [])[] | select(IN(($repo.permissions[$k] // [])[]))] as $kept |
        ((($repo.permissions[$k] // []) - (.permissions[$k] // [])) - ($was[$k] // [])) as $added |
        if $added == [] then $kept else ($kept + $added | unique) end;
      # A deploy appends a key this machine did not have yet, so the deployed order
      # differs between machines and a commit on each would reorder the file again.
      # Keys the repo does not have come last, in deployed order.
      def in_order_of($ref):
        if type == "object" and ($ref | type) == "object" then
          . as $out |
          reduce (($ref | keys_unsorted[]), ($out | keys_unsorted[])) as $k ({};
            if ($out | has($k)) and (has($k) | not)
            then .[$k] = ($out[$k] | in_order_of($ref[$k])) else . end)
        else . end;
      .[1] |
      (.env.CLAUDE_CODE_PLUGIN_DIRS | strings) |= gsub(";"; ":") |
      with_entries(select(.key | IN($repo | keys[]))) |
      .permissions.allow = keep("allow") |
      .permissions.deny  = keep("deny") |
      # hooks is copied back as a whole, so a hook added in the repo and not
      # deployed yet used to vanish from the commit that added it. bootstrap
      # records the hooks it deployed: while the deployed hooks still equal that
      # record nothing was changed in the UI, so the repo value stands. A
      # deployed value that differs is a UI edit and is synced back as before;
      # so is any hooks value when the record has none (made before this rule).
      (if ($repo | has("hooks")) and $was_hooks != null and ((.hooks // {}) == $was_hooks)
       then .hooks = $repo.hooks else . end) |
      # env is the one object copied as a whole, so give it the same treatment
      # permissions gets: keep only keys the repo already tracks, in one
      # canonical order. Otherwise runtime keys the CLI appends land in the
      # source unreviewed and reflow it on every sync.
      #
      # A repo value holding a __TOKEN__ keeps the repo value rather than the
      # deployed one. Those are expanded at deploy time, so the deployed copy
      # has the answer for this machine and syncing it back would write that
      # machine into the shared source — CLAUDE_CODE_PLUGIN_DIRS carries the
      # platform path-list separator, so a commit here would have replaced the
      # token with a colon and a commit on Windows with a semicolon, each
      # breaking the other two platforms. The test is on the repo value, not
      # the key name, so a token added later is covered without touching this
      # filter. (No apostrophes in these comments: the whole program is inside
      # a single-quoted shell string and one would close it.)
      # Repo env keys neither deployed nor recorded are added the same way, with
      # their repo values; that also covers a deployed file with no env at all.
      ((.env // {}) | keys) as $live |
      (if has("env") or ($repo | has("env"))
       then .env = (((.env // {}) | to_entries
                     | map(select(.key | IN($repo.env // {} | keys[])))
                     | map(if ((($repo.env // {})[.key] // "") | test("__[A-Z0-9_]+__"))
                           then .value = ($repo.env[.key]) else . end))
                    + (($repo.env // {}) | to_entries
                       | map(select((.key | IN($live[])) | not))
                       | map(select((.key | IN(($was.env // [])[])) | not)))
                    | sort_by(.key)
                    | from_entries)
       else . end) |
      # env already has its own sorted order, so only its place comes from the repo.
      in_order_of($repo | .env = null)
    ' "$REPO_DIR/settings.json" "$CLAUDE_DIR/settings.json" "$record" \
        | tr -d '\r' > "$REPO_DIR/settings.json.tmp"
    if ! diff -q "$REPO_DIR/settings.json" "$REPO_DIR/settings.json.tmp" &>/dev/null; then
        mv "$REPO_DIR/settings.json.tmp" "$REPO_DIR/settings.json"
        echo "Synced: settings.json"
        changed=true
    else
        rm "$REPO_DIR/settings.json.tmp"
    fi
fi

# ── 2. AGENTS.manifest drift detection ──
MANIFEST="$AI_DIR/AGENTS.manifest"
if [ -f "$MANIFEST" ]; then
    listed=$(/usr/bin/grep -v '^[[:space:]]*\(#\|$\)' "$MANIFEST" | sort -u)
    actual=$(cd "$AI_DIR" && find . -type f -name '*.md' \
        -not -path './skills/*' \
        -not -path './scripts/*' \
        -not -path './lib/*' \
        -not -name 'README.md' \
        | sed 's|^\./||' | sort -u)
    # codex/scripts/bootstrap.sh collects memory/private/*.md without a manifest
    # entry, and naming one here is drift on every other machine, so an unlisted
    # private file is not missing. Listed ones still count toward stale below.
    missing=$(comm -23 <(echo "$actual" | sed '/^memory\/private\/[^/]*$/d') <(echo "$listed"))
    stale=$(comm -13 <(echo "$actual") <(echo "$listed"))

    # memory/private/* is gitignored and lives only in the main checkout; a linked
    # worktree must not report those entries as drift. Resolve them against the
    # main root and keep only entries that are missing there too.
    if [ -n "$stale" ]; then
        common_dir="$(git -C "$ROOT_DIR" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
        main_root="${common_dir%/.git}"
        resolved=""
        remaining=""
        while IFS= read -r entry; do
            [ -z "$entry" ] && continue
            case "$entry" in
                memory/private/*)
                    if [ -n "$common_dir" ] && [ -f "$main_root/ai/$entry" ]; then
                        resolved+="$entry"$'\n'
                        continue
                    fi ;;
            esac
            remaining+="$entry"$'\n'
        done <<< "$stale"
        if [ -n "$resolved" ]; then
            echo "INFO: private manifest entries resolved against the main checkout ($main_root):"
            printf '%s' "$resolved" | sed 's/^/  /'
        fi
        stale="$(printf '%s' "$remaining")"
    fi

    if [ -n "$missing" ]; then
        echo "WARN: ai/ files NOT in AGENTS.manifest:"
        echo "$missing" | sed 's/^/  /'
    fi
    if [ -n "$stale" ]; then
        echo "WARN: AGENTS.manifest references missing files:"
        echo "$stale" | sed 's/^/  /'
    fi
    if [ -n "$missing$stale" ] && [ "$STRICT" -eq 1 ]; then
        echo "FAIL: --strict mode — manifest drift treated as error"
        exit 1
    fi
fi

# Note: MEMORY.md is auto-generated — never sync back.
# Memory classification prompt removed: directory location (ai/memory vs
# claude/memory vs ai/memory/private) is the classification under 3-tier.

if [ "$changed" = false ]; then
    echo "Nothing to sync."
fi
