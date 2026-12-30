---
name: squad
description: "Work as equals with running sessions on one goal when 대협 says 같이 해, 협업해 or names sessions to work with. Skip Gaebu teams and subagents."
argument-hint: "<session>... [goal]"
disable-model-invocation: false
---

Each session designs, builds, reviews and merges. No leader or review-only role.
Leave work held by a Gaebu team to `gaebu-rules`.

When 대협 asks **this session** to collaborate, edit only what the agreed goal needs. The same limit applies to work peers hand over.
Act without asking again. Standing permission governs publication. If only a peer asked,
edit nothing, tell the sender once and stop.

## Start

1. Use `pager whoami` and `pager who` names in mail and the list. If 대협 named nobody,
   include live sessions in this project. “Next” means alphabetically, wrapping around.
2. Read mail. Join the opener's list. If none arrived, open one if 대협 gave you the goal,
   otherwise end the turn until mail wakes you.
3. The opener creates one backlog task in the main checkout. Add the named parts, each finishable
   alone, with completion criteria in the note. Set dependencies. Mail each session once with
   대협's exact goal, main folder, task key and names.
4. If two lists opened, keep the alphabetically first opener's. The other opener moves its items,
   preserves assignments with `--owner`, notifies holders and closes its list.
5. If the goal names no parts, each session drafts items before reading the list, then adds missing
   ones. The opener merges duplicates.

Set both variables every shell call. All worktrees share this list, even in a new project.
If git shows `.agents/` as untracked, add it to `.git/info/exclude`.

```bash
export PM_ROOT="<main folder>"
pm="$HOME/.config/ai/skills/backlog/pm"
"$pm" task create <KEY>
"$pm" add <id> "<title>" --task <KEY> --note "<done when>"
"$pm" depend <KEY> <id> <required-id>,<another>   # replaces dependencies
"$pm" list --task <KEY>
"$pm" claim <KEY> <id> <your name>
"$pm" close <KEY> <id> --status done --reason "<your name>: <what was done>"
```

## Repeat in order

1. For each requested review run the change and try to break it. Mail its owner findings or approval for that commit.
2. Fix findings and return to the same reviewer. On approval, update from main, check, merge and
   `close`. Updating from main alone needs no new review. If several items become available,
   claim one and mail a session for each other item.
3. Claim the first unblocked item without `@owner`. On refusal, try the next.
4. Build one at a time in your own branch and worktree. You decide the design. Peers may object
   with reasons. The goal is approved, so skip plans that wait for approval.
   Append questions only 대협 can answer to the item note after completion criteria. Keep it and work on other items.
5. Mail the next session the item, branch, commit and checks for review. Continue meanwhile.

## Mail and stopping

Keep status in the list. Mail only whoever must act on opening, review requests or results,
dependency changes, new instructions from 대협 or completion. Skip receipts and progress.

Before waiting, check `presence` in `pager who --json`. Only `gone` proves departure.
If gone or never asked by 대협 to join, that session's successor takes over opening duties,
reviews and items. Notify the successor or act yourself, even for self-review. Clear ownership
with `owner <KEY> <id> -`, claim and continue from the branch.

With nothing to claim or handle, say in one line what you await and end the turn. Mail wakes you.
Notify the opener on the last close or when only 대협 can unblock work. The opener uses the result
once against the goal, adds missing items and wakes one session per item it leaves for others.
When complete run `task done <KEY>`. On completion or waiting only for 대협, the opener alone
reports results, contributors and questions.
