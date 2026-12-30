# Backlog storage and recovery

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
  `Status` (open|draft|active), `Order` (per-task sequence), `Plan`, `Note` and optional `Owner` (session name).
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
- **Git** ignores `.agents/tasks/` after the worktree engine runs `ensure` and adds it
  to the common `info/exclude`. Otherwise the project must ignore the directory itself.
- **Fields** take a single line. Writers reject line separators and surrounding whitespace
  that the parser would discard. Put longer text in a plan and refer to it in the note.

## Write path

**All mutations go through `pm` (CLI) → `ops.ts` (atomic, lock-guarded) → `store.ts`.**
Skills never hand-edit the markdown. The plan archiver (`archive.ts`) is the one writer
outside ops: under the same lock, it rewrites the `Plan:` pointers in `closed.md`, in active
and archived tasks alike. See [command reference](commands.md).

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
refuses the document until the line is repaired by hand (see [editing rules](../SKILL.md#editing)). Validate never mutates;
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
