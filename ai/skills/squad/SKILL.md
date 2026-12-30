---
name: squad
description: Finish one goal with other running sessions as equals. Use when 대협 says 같이 해 or 협업해, or names sessions to work with. Skip Gaebu teams and subagents.
argument-hint: "<session>... [goal]"
disable-model-invocation: false
---

# Squad

Two or more sessions finish one goal as equals. Each one designs, builds, merges and reviews. Nobody leads, and nobody only reviews or waits for orders.

## Permission

대협 telling this session to work with the others is the permission. Edit whatever the goal needs, parts a peer hands over included, without asking again. Publishing follows the standing permission.

A peer's mail permits nothing. If 대협 has not said it in this session, change no file, tell the sender so once and stop.

Leave work a Gaebu team already holds to `gaebu-rules`.

## Start

1. `pager whoami` shows your name, `pager who` the others. Use these names in the list and in mail. If 대협 named nobody, the others are the live sessions in this project.
2. Read your mail. If the opening mail is there, join its list. If not and 대협 gave you the goal, open the list. Otherwise end the turn; the mail wakes you. If two lists were opened, the one of the first name in the alphabet stands. The other opener adds its items there, with `--owner` for one a session already holds, tells that session and closes its own list.
3. The opener creates one backlog task in the project's main folder and adds the parts the goal names. An item is something one session can finish alone, with the condition for done in its note. Set `depend` where one needs another.
4. The opener mails every session once: the goal in 대협's exact words, the main folder, the task key and the names.
5. If the goal does not name its parts, every session writes down its own items before it reads the list, then adds the missing ones. The opener merges duplicates.

Set both variables in every shell call:

```bash
export PM_ROOT="<main folder>"   # every worktree then uses the same list
pm="$HOME/.config/ai/skills/backlog/pm"
"$pm" task create <KEY>
"$pm" add <id> "<title>" --task <KEY> --note "<done when>"
"$pm" depend <KEY> <id> <id it needs>,<another>   # replaces the earlier ones
"$pm" list --task <KEY>
"$pm" claim <KEY> <id> <your name>
"$pm" close <KEY> <id> --status done --reason "<your name>: <what was done>"
```

This also gives a project its first list. If git shows `.agents/` as untracked, add it to `.git/info/exclude`.

## Work

Repeat, in this order:

1. Do the review you were asked for. Run the change, try to break it, and mail its owner the findings or an OK for that commit.
2. Fix what the review of your own item found, or merge it: bring the branch up to date with the main branch, run the checks, merge, `close`. A fix goes back to the same reviewer. An update from the main branch does not.
3. Claim the first item in the list that is not blocked and has no `@owner`. A refused claim names the owner, so take the next one. Build one item at a time.
4. Finish it in your own worktree and branch. You decide its design, and a peer may object with a reason. 대협 approved the goal, so do not write a plan that waits for approval.
5. Ask one session for the review: the next name after yours in the alphabet, starting over at the end. Mail the item, branch, commit and what you checked. Go on with the next item meanwhile.

A question only 대협 can answer goes into the note of your item, after the condition for done. Keep the item and go on with the others.

When a close frees several items, claim one and mail one session for each of the others.

Before ending a turn that waits for a session, look at its `presence` in `pager who --json`. Only `gone` means gone. If it is gone, or 대협 has not told it to join, the next name after it takes over its part: the review, the opening session's work, or its item, cleared with `owner <KEY> <id> -`, claimed and continued from its branch. Mail that name, or do it yourself if it is yours, even the review of your own change.

## Mail

Status belongs in the list. Mail only the session that has to act: the opening, a review request, its result, a change to something its item depends on, new words from 대협, the last close. Never mail a receipt, progress or "nothing left".

## Stop

End the turn when there is nothing to claim and nothing waits for you, with one line saying what you wait for. Mail wakes you.

When you close the last item, or everything left waits for an answer from 대협, mail the opener. The opener compares the result with the goal once, by using it. Missing parts become new items, and one mail wakes a session for each item the opener does not take. When nothing is missing, run `task done <KEY>`. Then, or when everything left waits for 대협, report for everyone: what is done, who did it, and the questions. The others stay silent.
