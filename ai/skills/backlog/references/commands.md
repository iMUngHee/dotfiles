# Command reference

Use [pm](../SKILL.md#running-pm). For stores older than `.agents/tasks/` see PLATFORMS.md.

## Read and hand off

- `list [--task KEY] [--json]` shows eligible items by priority, task, order and id, then blockers and inbox count.
  Unknown task keys fail. `tree` groups open work by task.
- `get <id>` joins the note, plan goal and next step, task memory and recent completed siblings.
  `recent [--limit N]` combines non-archived closed histories by date (default 20).
- `next` lists candidates without selecting one or including inbox items.
  For a prompt alone, return `next <id>` output verbatim.
- To work here, check ownership and blockers. For a linked plan, [bind this session](../SKILL.md#session-binding)
  with `select`, then use `/design continue` for draft review or the next unchecked active step.
  With no plan, use `/design <id>` and bind on persist.
- Only for an explicit request to hand off to another session, use [summon](../../summon/SKILL.md)
  to find a matching live session first. Send the prompt. The recipient must check ownership
  and blockers and bind its own session.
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
On `execution root mismatch`, switch to the plan worktree. Never execute plans in main.

- [Persist](../SKILL.md#session-binding) reserved content with `- [ ] N. <step>` under
  `## Implementation Steps`. For `pm_loop: false` use `--standalone`.
- `approve KEY <id>` activates a draft. Use `plan-step check|uncheck <plan> N` for steps.
- `complete KEY <id> --plan P --status done|dropped [--reason TEXT]` closes both records
  and collects `## Deferred` items. Dropped requires a reason.
- `plan KEY <id> PATH|-` links or clears a plan. Clearing reopens the item. For draft or active
  links use `complete` instead.
- `reclassify KEY <id> --plan P --status done|dropped [--reason TEXT]` corrects an exact closed pair.
  Dropped requires a reason. Done forbids one and removes stale reasons.
- `worktree validate --all` checks mappings. `worktree prune --plan P` requires a terminal plan and
  refuses while ignored files would be lost.

## Erroneous records

Use `expunge KEY <id> [--force]` only for records created by a malformed command. It permanently removes the block
from backlog, closed history or inbox (key `_INBOX`) and releases its id. Back up the untracked
file first. Drop real abandoned work to preserve history.

The item must exist, have no dependents and have no surviving plan at the recorded path or
`.agents/plans/archive/<basename>`. `--force` bypasses only the plan check when a closed link
cannot be cleared. Archived tasks reject writes. Restore, expunge and rearchive with an empty backlog.
