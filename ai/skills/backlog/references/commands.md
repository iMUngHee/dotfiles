# Command reference

Use [pm](../SKILL.md#running-pm). For stores older than `.agents/tasks/` see PLATFORMS.md.

## Read and hand off

- `list [--task KEY] [--json]` shows eligible items by priority, task, order and id, then blockers and inbox count.
  Unknown task keys fail. `tree` groups open work by task.
- `get <id>` joins the note, plan goal and next step, task memory and recent completed siblings.
  `recent [--limit N]` combines non-archived closed histories by date (default 20).
- `next` offers candidates without selecting one or including inbox items. `next <id>` prints a kickoff prompt.
  Ask where to run it and wait for the user's choice.
  To continue here, use [session-aware select](../SKILL.md#session-binding) for a linked plan. Only if no plan exists, run `/design <id>` and bind on persist.
  Resume at the next unchecked step. For handoff copy the prompt
  with `pbcopy`, Linux `wl-copy` or `xclip`, or Git Bash `clip.exe`, then stop.
- `validate` checks [invariants](store.md#invariants-validate) after retro. Errors exit 1.

## Tasks and items

- `task create|done|archive|restore KEY`. Finish or archive only empty backlogs. Restore reactivates an archive.
- `add <id> <title> (--task KEY | --inbox) [-p PRIORITY] [-o ORDER] [--note TEXT] [--owner SESSION]`.
  Order must be a positive integer. Only `triage <id> KEY` brings inbox work into the list.
- `claim KEY <id> SESSION` takes unowned work. One concurrent claimant wins. Repeating your claim succeeds.
  Conflicts name the holder and exit 1. `owner KEY <id> SESSION|-` replaces or clears the holder.
  Use `[A-Za-z0-9_][A-Za-z0-9_.-]*`. Assignment leaves eligibility and session binding unchanged.
- `note KEY <id> TEXT|-` and `retitle KEY <id> TITLE|-` change only that open field.
  Clearing leaves an empty Note or bare `- **id**`. Newlines and U+2028/2029 fail before writing.
  `reprioritize KEY <id> P0|P1|P2|P3` changes priority.
- `depend KEY <id> id1,id2|-` replaces or clears dependencies. Only open backlog targets block,
  even across tasks. Resolve the first blocker before checking Order. `reorder KEY <id> N|-` sets a
  positive integer or removes Order. An earlier numbered sibling blocks a numbered item in that task
  regardless of dependencies. Use `-`, never 0, to leave the sequence.
- `close KEY <id> --status done|dropped --reason TEXT` or `drop KEY <id> --reason TEXT` ends work
  without a plan. State the outcome or why it stopped.
- `memory KEY add TITLE [--note TEXT] [--date DATE]` atomically updates or adds a retro decision by title.
  Date defaults to today.

## Plans

Run lifecycle commands in the plan worktree or from main, which routes there.
Another worktree gets `execution root mismatch`.

- `persist` consumes reserved staged content. Under `## Implementation Steps` it rejects
  checkboxes outside the form `- [ ] N. <step>`.
  `pm_loop: false` requires `--standalone`. `approve` activates plan and item. `complete` closes both
  and harvests deferred work. These writes are recoverable. Standalone transactions cover only
  the plan. `plan-step` serializes checkbox changes.
- `plan KEY <id> PATH|-` links or clears a plan. Clearing reopens the item. Neither works on a live
  draft or active link. Use `complete`. A missing or terminal link can change.
- `reclassify KEY <id> --plan P --status done|dropped [--reason TEXT]` journals a correction to an exact closed pair
  together. Dropped requires a reason. Done forbids one and removes stale reasons.
  Returns `reclassified` or `unchanged`.
- `select` sets the launcher. `worktree` calls the shared resolve, ensure, validate and prune engine.
  `worktree prune --plan <done-or-dropped-plan>` rechecks the mapping. Main cannot host execution.

## Erroneous records

Use `expunge KEY <id> [--force]` only for records created by a malformed command. It permanently removes the block
from backlog, closed history or inbox (key `_INBOX`) and releases its id. Back up the untracked
file first. Drop real abandoned work to preserve history.

The item must exist, have no dependents and have no surviving plan at the recorded path or
`.agents/plans/archive/<basename>`. `--force` bypasses only the plan check when a closed link
cannot be cleared. Archived tasks reject writes. Restore, expunge and rearchive with an empty backlog.
