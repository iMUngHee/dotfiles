# Finding work

Use this when 대협 asks what would be worth doing. The answer is about three candidates that nobody
had to point out. Read only, and start none of them.

## Where to look

Go through all four. The first two find what a list, a plan or the git log never shows.

1. **What 대협 had to say more than once.** These files hold only what 대협 typed, so read them in full
   instead of searching the transcripts for words you already expect.

   ```bash
   root="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"
   jq -r --arg p "$root" 'select(.project | gsub("\\\\"; "/") | startswith($p)) | "\(.timestamp / 1000 | strftime("%F")) \(.display)"' ~/.claude/history.jsonl
   jq -r '"\(.ts | strftime("%F")) \(.text)"' ~/.codex/history.jsonl   # records no folder
   ```

   Look for the same correction in two sessions, an instruction repeated until it worked, and a wish
   nobody took up. People complain about a tool where they use it: when the project is a tool or a
   configuration for other projects, read the prompts of every project. Then read the notes sessions
   left: `.agents/tasks/*/memory.md`, and `~/.claude/projects/*/memory/` where Claude Code kept its own. A
   written workaround is a defect nobody repaired.
2. **The tree as a stranger sees it.** List the folders with the most files, then open them.

   ```bash
   git ls-files | sed 's#[^/]*$##' | sort | uniq -c | sort -rn | head -20
   ```

   Say in one sentence what each folder is for. A folder that needs an "and" mixes purposes. Put
   folders of the same kind side by side and ask about each file that only one of them has. Look also
   for a name that no longer fits what is inside and for things nothing refers to.
3. **What was called done, against the goal it served.** Take the goals in `AGENTS.md`, the promises
   in the README and the plans closed last. Try the one that matters most and see whether it holds.
4. **The best of its kind.** Compare with one outside example or the newest release of what the
   project builds on. Keep only what fills a gap found here.

## What counts

Drop a candidate unless all of these hold:

- You can show it: dates and words from the record, a path, or a command with its count.
- It is still true now. Look for a later commit, test or document that settled it.
- 대협 did not turn it down or put it off.

Put first what costs 대협 the most turns. Three sure ones are worth more than nine with noise.

## What to offer

For each candidate, give what is wrong, the evidence, the repair, and one line on what will be
different.

Then list what the tree showed under its own heading, one line each with the path: folders to sort,
names that no longer fit, files only one sibling has, things nothing refers to. Leave none out for
being small. 대협 otherwise finds these by opening the folder.

Say which one you would take first and leave the choice to 대협. Add what 대협 picks with `pm add`.

## Repairs that last

A mistake or a complaint that came twice needs a repair that makes a third time impossible. The first
time, the smallest mechanism is enough. After that, take the first of these that works, and say why
the ones before it do not:

1. Structure: one owner, one way to do it, the old way deleted.
2. A type or an interface that cannot express the mistake, or an error that names the right way.
3. A check in the hook or CI that runs by itself.
4. A test of the behavior.
5. Text, for judgment only. Nothing fails when an agent skips it.

Show that the check or test fails on the mistake that really happened. A note that tells the next
session how to work around a defect is not a repair. When the cause is in another repository of
대협, the repair belongs there: name that repository and the change.
