---
name: pm-roadmap
description: "Manage a project's per-task backlog under .agents/tasks/ and generate the next-task kickoff prompt: show what to work on next, add or close items. Reads are model-invocable; writes also fire from design and retro lifecycle gates. Skip planning a specific task (design) and closing a landed plan (retro)."
argument-hint: "list | tree | get <id> | next [id] | validate | task ... | add ... | plan ... | note <KEY> <id> <text|-> | retitle <KEY> <id> <title|-> | reorder <KEY> <id> <order|-> | approve <KEY> <id> | persist <KEY> <id> <plan> | complete <KEY> <id> --plan P --status done|dropped | reclassify <KEY> <id> --plan P --status done|dropped [--reason T] | plan-step <check|uncheck> <plan> <N> | select --plan P | worktree <resolve|ensure|validate|prune> | archive-plans [--dry-run] | expunge <KEY> <id> [--force] | triage ... | memory ..."
allowed-tools: Bash, Read, Write, Edit, Glob, Grep, AskUserQuestion
disable-model-invocation: false
---

Manage the per-project backlog in the **task-first model**: each task owns its backlog,
its unbounded closed history and its memory, under `<git-root>/.agents/tasks/<KEY>/`.

Arguments: $ARGUMENTS

## System — the pm-* loop

One of three skills. **This skill owns *backlog* + the shared task store.**

```
(retro · memory)       ┐
(pm-roadmap · backlog) ┴──▶  (design · plan)
        ▲__________________________│   retro closes the item, feeds memory + backlog back
```

A **task** (`<KEY>`) is a first-class record — an epic/feature with a lifecycle. Its
**items** are the workable units inside it. A task owns: `task.md` (status), `backlog.md`
(open items), `closed.md` (done/dropped history, **unbounded**), `memory.md` (retro). The cross-task roadmap is **derived at read time** by scanning
`tasks/*` — there is no single roadmap file.

## Model & storage

```
.agents/
  tasks/
    <KEY>/  task.md  backlog.md  closed.md  memory.md
    _inbox.md                   # untriaged items in the shared lock/write domain
    archive/<KEY>/              # torn-down tasks (writes refused; ids stay reserved)
    .lock/                      # transient token-owned directory lock; absent while idle
  plans/*.md                    # design plans (frontmatter `pm_loop: true|false`, true when absent)
  state/  current.txt
```

- **task.md**: `status: active | done`. `done` is set by `task done` (refused while items are open);
  auto-reopens to `active` when a new item is added. An archived task is one whose directory is
  under `archive/`; its status does not say so.
- **backlog item** (`backlog.md`, block grammar `- **id**` + `Key: Value`): `Priority`,
  `Status` (open|draft|active), `Order` (per-task sequence), `Plan` and `Note`.
- **closed item** (`closed.md`): `Status` (done|dropped), `Plan`, `Reason` (required for
  dropped, and for done without a plan), `Closed` (date), `ClosedSource`. **Unbounded — never trimmed.**
- **id**: globally unique across all tasks' backlog+closed, **never reused** (closed ids stay
  reserved, incl. archived tasks), aligned 1:1 with the plan slug. Kebab-case. **One exception:**
  `expunge` releases an id, because the invariant protects ids that named real work and an
  expunged item named none. Every other path keeps ids reserved forever.
- **Plan**: 1:1 — at most one item (backlog or closed, any task) per plan path.
- **pointers**: main `current.txt` selects the launcher plan; each managed worktree has a
  local execution `current.txt`. Every writer uses checkout-local lock+content-CAS.
  `current.txt` remains checkout-local.

## Single write path

**All mutations go through `pm` (CLI) → `ops.ts` (atomic, lock-guarded) → `store.ts`.**
Skills never hand-edit the markdown. The plan archiver (`archive.ts`) is the one writer
outside ops: under the same lock, it rewrites the `Plan:` pointers in `closed.md`, in active
and archived tasks alike. Run the CLI:

```bash
pm="$HOME/.config/ai/skills/pm-roadmap/pm"
"$pm" <subcmd> [args]
```

`pm` works on the repository of the current folder (`PM_ROOT` overrides it) and installs its
packages on first use. Shell variables do not outlive one Bash call, so set `pm` in every
command that uses it.

For agent-session `persist` and `select` flows, forward the exact metadata from the
injected session-routing block on the same invocation:

```bash
PM_SESSION_TOOL="<injected session tool>" PM_SESSION_ID="<exact injected session id>" "$pm" persist <KEY> <id> <plan> --title "<title>"
PM_SESSION_TOOL="<injected session tool>" PM_SESSION_ID="<exact injected session id>" "$pm" select --plan <plan>
```

Do not sanitize or invent either value. `session_binding: bound` is the only successful
agent-session handoff. `session_binding: unbound (<typed reason>); do not retry persist`
means the persist transaction committed but routing did not; report it and stop without
replaying the mutation. `session_binding: unbound (<typed reason>); do not retry select`
has the same stop rule. `session_binding: not_requested` is allowed only for explicit
launcher callers that do not claim ownership for an agent session.

Every command, and the worktree engine's `ensure`, stops with `unsupported legacy store` when
main still has `.agents/ROADMAP.md` or `.agents/inbox.md`, the formats before `tasks/`. The
converter is gone from this skill; commit 45008de still has it (`pm-roadmap.ts migrate` previews,
`migrate --apply` converts).

## Subcommands

- **list** / **tree** — eligible next candidates (sorted `priority, taskKey, order, id`) + blocked + inbox count / per-task backlog. Each blocked row names its cause — `(dependency)` for an unresolved `DependsOn`, or `(earlier Order — clear it with reorder ...)` for a lower-Order sibling in the same task. The two are different problems: `depend` has no effect on an item that an Order chain is blocking.
- **get `<id>`** — an item's join view (plan goal + next step, task memory, recent done-sibling notes, note).
- **next `[id]`** — paste-ready kickoff prompt. Target: explicit id, else the candidate list (`Choose a candidate` — never auto-picks an eligible item; `_INBOX` excluded). After emitting, ask whether to run it **here** (no copy — a linked plan first runs session-aware `pm select --plan <plan>`, while an unplanned item proceeds into `/design <id>` and binds on persist; then resume the plan's next unchecked step) or **hand off** to a fresh session (copy to the clipboard with `pbcopy`; `wl-copy`/`xclip` on Linux, `clip.exe` in Git Bash; then stop).
- **recent** — derived recent-closed view (the `closed.md` of every task outside `archive/`, merged by date, capped).
- **validate** — full-scan invariant check (C1–C17; see below). Exit 1 on errors. `/retro` runs it after its sink.
- **task `create|done|archive|restore` `<KEY>`** — task lifecycle. `archive` refuses if open items remain; `restore` re-activates an archived task.
- **add `<id> <title>` (`--task KEY` | `--inbox`) [-p] [-o] [--note]** — append a workable unit (or an untriaged inbox item). `-o` takes a positive-integer order; `--note` attaches a note.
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

## Lifecycle (automatic — implemented in /design and /retro)

| Moment | Write (via ops) |
|---|---|
| design **persist** | reservation lock → store lock; journal-create canonical plan/item, seed target, main CAS → selected or parked |
| **`승인`** | `approve` journals plan + item `draft → active` together |
| **`취소`** | `complete --status dropped` journals plan + item terminal state, then exact pointer cleanup |
| **`/retro`** done/dropped | `completePlanFromRetro` — plan→terminal + item backlog→closed + structured `## Deferred` harvest + clear pointers, all-or-nothing |
| **`/retro`** memory harvest | `addTaskMemory` (CLI `memory add`) — durable decisions → `tasks/<KEY>/memory.md`; a separate write, OUTSIDE the close transaction's lock |

## Invariants (validate)

Errors: **C1**–**C7**, **C9**, **C11**, **C14** and **C15** preserve the existing id,
plan-link, status, pointer, and dependency contracts (there is no C8, C12 or C13).
Warning: **C10** (a duplicated `Order` within a task). **C16** rejects duplicate non-terminal worktree
ownership and main-checkout execution mappings. **C17** reports any line in
`backlog.md`/`closed.md`/`memory.md`/`_inbox.md` that belongs to no item block —
including a heading superseded by a later `# `. The parser drops such a line, so every writer
refuses the document until the line is repaired by hand (see Rules). Validate never mutates;
fix the others via ops.

## Plan archiving

After a persist, `/design` runs `pm archive-plans [--dry-run]`: terminal plans **≥30 days** old
and unreferenced move to `plans/archive/`. A match in main or any Git-managed worktree current
protects the plan; the archiver never clears pointers.

## Worktrees

Managed worktrees symlink only `.agents/tasks` and `.agents/plans` to canonical main;
`_inbox.md` lives inside tasks. `.agents/state/` is always real and local. The shared
worktree engine is the only topology writer, while lifecycle commands
canonicalize shared writes to main as required.

## Rules

- All file content English; quoted triggers may stay Korean.
- **Every field value is single-line.** The block grammar stores one line per `Key: Value`,
  so a value carrying a newline (or a Unicode line separator, or leading/trailing whitespace
  the parser would trim) is refused at write time rather than silently truncated. **Long prose
  belongs in `.agents/plans/*.md`**, which has no grammar constraint; a task-memory note keeps
  a one-line summary plus the plan reference.
- **Never hand-edit `tasks/*` markdown — always go through the CLI/ops.** That is the single write path (lock + atomic write + lossless serialize).
  One sanctioned exception: repairing C17 damage. A document that already carries lines outside
  any item block is refused by every writer (so the CLI cannot repair it), which makes that file
  read-only until a human folds the stranded text back into a field or moves it to a plan.
  Confirm the repair with `pm validate`. Other documents and tasks stay writable.
- Reads (`list`/`tree`/`get`/`next`/`recent`/`validate`) are safe to auto-invoke; mutations come from lifecycle gates or explicit subcommands.
- `tasks/` is meant to stay out of git (durability is the files themselves, not git). Only the worktree engine's `ensure` writes the ignore entry (the Git-common `info/exclude`); a repo that never ran it must ignore `.agents/tasks/` itself.
