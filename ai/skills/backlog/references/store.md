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

Write through `pm`. If blocked on `.agents/tasks/.lock/`, check the owner and wait for release.
Never break a live or unverifiable lock.

Let `pm worktree` manage links to main's tasks and plans. Keep tasks out of git.
Each checkout has its own `.agents/state/current.txt`. Main selects the launcher only.
If persist parks a plan, [select it](../SKILL.md#session-binding) before resuming.

After persist, design runs `archive-plans` (preview with `--dry-run`). Terminal plans dated at
least 30 days ago move to `plans/archive/` unless referenced by any checkout's current pointer.
Closed links follow the move, including those in archived tasks.

## Invariants (validate)

`validate` reads only. Fix errors through [pm](commands.md) except C17.

C17 blocks writes to a file with stranded text, including a superseded heading.
Have a human move that text into a field or plan, then run `validate` again.
