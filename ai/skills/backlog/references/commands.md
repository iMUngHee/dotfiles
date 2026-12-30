# Command reference

Run each command with [the pm launcher](../SKILL.md#running-pm). For a store predating
`.agents/tasks/`, see the migration instructions in the repository's PLATFORMS.md.

## Subcommands

- **list** / **tree** — eligible next candidates (sorted `priority, taskKey, order, id`) + blocked + inbox count / per-task backlog. `list --task KEY` shows one task and fails when it is not there. Each blocked row names its cause — `(dependency)` for an unresolved `DependsOn`, or `(earlier Order — clear it with reorder ...)` for a lower-Order sibling in the same task. The two are different problems: `depend` has no effect on an item that an Order chain is blocking.
- **get `<id>`** — an item's join view (plan goal + next step, task memory, recent done-sibling notes, note).
- **next `[id]`** — paste-ready kickoff prompt. Target: explicit id, else the candidate list (`Choose a candidate` — never auto-picks an eligible item; `_INBOX` excluded). After emitting, ask whether to run it **here** (no copy — a linked plan first runs session-aware `pm select --plan <plan>`, while an unplanned item proceeds into `/design <id>` and binds on persist; then resume the plan's next unchecked step) or **hand off** to a fresh session (copy to the clipboard with `pbcopy`; `wl-copy`/`xclip` on Linux, `clip.exe` in Git Bash; then stop).
- **recent** — derived recent-closed view (the `closed.md` of every task outside `archive/`, merged by date, capped).
- **validate** — full-scan invariant check ([checks](store.md#invariants-validate)). Exit 1 on errors. `/retro` runs it after its sink.
- **task `create|done|archive|restore` `<KEY>`** — task lifecycle. `archive` refuses if open items remain; `restore` re-activates an archived task.
- **add `<id> <title>` (`--task KEY` | `--inbox`) [-p] [-o] [--note] [--owner SESSION]** — append a workable unit (or an untriaged inbox item). `-o` takes a positive-integer order; `--note` attaches a note.
- **claim `<KEY> <id> <session>`** — sets the session on an open item nobody holds. Exits 1 and names the holder otherwise. When sessions claim at the same moment, one succeeds. Repeating your own claim succeeds.
- **owner `<KEY> <id> <session|->`** sets, replaces or clears the session on an open item. Use letters, digits, underscores, dots and hyphens. Start with a letter, digit or underscore.
  Assignment leaves eligibility and session binding unchanged. Inbox items appear in the list only after triage.
- **persist / approve / complete / plan-step** — recoverable lifecycle commands. Persist
  consumes reservation-bound staged bytes and refuses a checkbox under
  `## Implementation Steps` that does not read `- [ ] N. <step>`, and a `pm_loop: false` plan
  without `--standalone`; approve changes plan+item together; complete
  terminals plan+item/harvest together; plan-step serializes checkbox writes. Standalone
  variants journal only the plan. Call them from the plan's worktree or from main, which
  runs them in that worktree; another plan's worktree gets `execution root mismatch`.
- **reclassify `<KEY> <id> --plan P --status done|dropped [--reason T]`** — journaled
  correction for an already-closed linked plan+item. Requires exact id/plan linkage;
  `dropped` requires a non-empty reason, while `done` rejects a reason
  and removes any stale one. Reports `reclassified` or an idempotent `unchanged`.
- **select / worktree** — explicit launcher selection and thin wrappers around the shared
  resolve/ensure/validate/prune engine. Terminal cleanup is
  `worktree prune --plan <done-or-dropped-plan>`; the engine derives and revalidates its
  mapping. Main is never an execution mapping.
- **note `<KEY> <id> <text|->`** / **retitle `<KEY> <id> <title|->`** — edit an open item's
  Note or its title and leave its other fields alone. `-` clears: an empty `Note` is what
  creation writes, and an empty title renders the bare `- **id**` header. Both refuse a value the
  block grammar cannot represent (newline, `U+2028/9`) before writing a byte, and both work on
  `backlog.md` only — a closed item's note is history, and an archived task is refused by name.
- **close `<KEY> <id> --status done|dropped --reason T`** / **drop `<KEY> <id> --reason T`** —
  end an item that never had a plan, with what was done or why it stopped. An item with a plan
  is refused: `complete` ends both.
- **plan / reprioritize / reorder / depend / triage** — lower-level
  item transitions and escape hatches. Design/retro use the lifecycle commands above.
  `plan <KEY> <id> <plan|->` links a plan, or with `-` clears the link and makes the item `open`
  again. While the linked plan is draft or active, both are refused and `complete` ends item and
  plan together; a link to a plan that has ended or is gone can be changed.
  `reorder <KEY> <id> <order|->` takes a positive integer, or `-` to **remove** the Order field
  (`0` stays rejected — absent already means "no position", and storing a literal `0` would give
  the same state two encodings). Removing it is how an item leaves a per-task Order chain, since
  only the lowest Order in a task is eligible.
- **expunge `<KEY> <id>` [`--force`]** — erase a write that should never have existed. Removes
  the block outright from `backlog.md`, `closed.md`, or `_inbox.md` (use `_INBOX` as the key)
  with **no tombstone**, and **releases the id**. This is NOT a lifecycle transition: `drop`
  means "closed as dropped, with a tombstone" and is what a real abandoned item gets. Reach for
  `expunge` only when a malformed command created the record — `drop` on such a record makes it
  permanent, which is the trap it exists to undo. Three preflight guards, all before any write:
  the item must exist; its `Plan:` must not resolve to a plan that still exists (checked as the
  recorded path **or** `.agents/plans/archive/<basename>`, because the archiver rewrites that
  pointer *after* moving the file); and no other item's `DependsOn` may name it. `--force`
  relaxes **only** the plan guard — needed because `plan` cannot unlink a closed item, which
  would otherwise strand it forever. Irreversible, and `tasks/` is not in git: copy the file
  aside first. **Archived tasks are refused**, like every other item mutator — `archive/` is a
  read-only tombstone (the plan archiver's `Plan:` pointer rewrite aside). An id inside an archived task is still reserved, so to free it restore,
  expunge, then re-archive: `task restore <KEY>` → `expunge <KEY> <id>` → `task archive <KEY>`
  (re-archiving requires the backlog to be empty, which it is if you only expunged).
- **memory `<KEY> add <title>` [`--note T`] [`--date D`]** — upsert a durable-decision note into `tasks/<KEY>/memory.md` (upsert by title; lock + atomic write via ops). **/retro's durable-decision sink**. Date defaults to today.
