# Backlog storage and recovery

Read the roadmap across `.agents/tasks/*` on demand. Each task has 4 files.

| File | Contents |
|---|---|
| `task.md` | `active` or `done`. Finish only with no open items. Adding one reactivates the task. |
| `backlog.md` | Priority, Status (open, draft, active), Order within task, Plan, Note, optional Owner and DependsOn |
| `closed.md` | Untrimmed done/dropped history, Plan, Closed date, ClosedSource and Reason (required for drops and unplanned completions) |
| `memory.md` | Decisions recorded by retro |

At the tasks root, `_inbox.md` awaits triage. Location under `archive/<KEY>/` determines archive
status. Archived tasks reject item writes. Kebab-case ids match plan slugs and stay unique across
open, closed, inbox and archived records. Only [expunge](commands.md#erroneous-records) releases one.
Each plan path belongs to at most one item.

## Writes and worktrees

Use `pm`. Never edit task files by hand. `ops.ts` writes atomically via `store.ts` under the temporary
token-owned `.lock/`. Blocks start with `- **id**` and use `Key: Value` lines. Writers reject line
separators and surrounding whitespace lost in parsing. Link long material in the plan.

Only the worktree engine manages links. It symlinks only main's `.agents/tasks` and `.agents/plans`.
`ensure` excludes tasks via common `info/exclude`. Otherwise ignore tasks yourself.
Each checkout owns its real `.agents/state/current.txt`, updated under lock by comparing content
before replacement. Main selects the launcher, worktrees select execution. Shared writes target main.

- Design defaults `pm_loop` to true. Persist locks reservation then store, journals plan and item,
  seeds the worktree and selects on main if its pointer still matches. Otherwise the plan stays parked.
- Approval journals draft to active. Cancellation or retro completion journals terminal status,
  moving the linked item to history, harvesting structured `## Deferred` and clearing only matching
  pointers. Retro writes memory separately.
- After persist, design runs `archive-plans` (`--dry-run` previews). Terminal plans dated at least
  30 days ago move to `plans/archive/` unless referenced by any checkout's current pointer.
  Under the same store lock, `archive.ts` alone rewrites closed plan links even in archived tasks.
  It never clears pointers.

## Invariants (validate)

`validate` reads only. C1–C7, C9, C11, C14 and C15 check ids, links, status, pointers and dependencies.
C10 warns on duplicate Order in a task. C16 rejects shared nonterminal worktrees and main execution.

C17 means a writer would lose text outside a block in backlog, history, memory or inbox,
including a heading superseded by another `# `. Writers refuse the affected document until a human [repairs the stranded text](../SKILL.md#editing).
Fix other errors through [pm](commands.md).
