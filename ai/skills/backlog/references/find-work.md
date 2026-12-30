# Finding work

When 대협 asks for ideas, investigate read-only and offer about three solid candidates.
Start none. Check all four sources.

1. Read the full prompt histories for repeated corrections across sessions, instructions repeated
   until followed and unmet wishes. For shared tools or settings include every project's prompts.
   Look for workarounds in `.agents/tasks/*/memory.md` and `~/.claude/projects/*/memory/`.

   ```bash
   root="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"
   jq -r --arg p "$root" 'select(.project | gsub("\\\\"; "/") | startswith($p)) | "\(.timestamp / 1000 | strftime("%F")) \(.display)"' ~/.claude/history.jsonl
   jq -r '"\(.ts | strftime("%F")) \(.text)"' ~/.codex/history.jsonl   # records no folder
   ```

2. Open the busiest folders. Describe each in one sentence. An “and” suggests mixed purposes.
   Compare folders of the same kind for unmatched files. Find misleading names and unused files.

   ```bash
   git ls-files | sed 's#[^/]*$##' | sort | uniq -c | sort -rn | head -20
   ```

3. Compare recently closed plans with `AGENTS.md` goals and README promises. Try the most important one.
4. Compare a leading outside example or the latest upstream release. Keep only ideas filling local gaps.

## What to offer

Verify each problem still exists against later commits, tests and docs. Exclude rejected or deferred
work. Rank by turns cost to 대협. Give the problem, the repair and one line on its effect.
Show evidence with dated words, a path or a command with its count. Prefer fewer solid candidates to padding.

Under a separate heading list **every** tree finding, however small, one line per path.
Recommend the first change. Let 대협 choose and add the selection with `pm add`.

## Repairs that last

Use the smallest mechanism the first time. On repetition prevent a third occurrence.
Choose the first effective repair and explain why earlier ones fall short.

1. One owner and one path. Delete the old path.
2. A type or interface excluding the mistake, or an error naming the correct action.
3. An automatic hook or CI check.
4. A behavior test.
5. Text only for judgment calls.

Reproduce the actual failure with the check or test. A workaround note leaves the defect.
If the cause belongs in another repository of 대협, name that repository and the change it needs.
