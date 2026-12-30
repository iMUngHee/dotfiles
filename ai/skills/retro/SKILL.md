---
name: retro
description: "Post-work retrospective that closes the landed plan in the pm loop and harvests follow-ups and durable per-task decisions. Use at end of session after significant work, never mid-task."
argument-hint: "[commit range, e.g. HEAD~3, or blank for HEAD~5]"
allowed-tools: Bash, Read, Write, Glob, Grep, Edit
disable-model-invocation: false
---

Analyze the recent work and close the loop — consolidate learnings into the task store, not accumulate.

Range: $ARGUMENTS (if empty, default to HEAD~5..HEAD)

## How retro works with backlog and design

`retro` is the **memory** owner + loop-closer of the project-management system:

```
(retro · memory | backlog · items)  ──▶  design · plan
        ▲______________________________________│
        retro: on a landed plan → close the backlog item, harvest follow-up workable units → backlog, harvest durable decisions → that task's MEMORY
```

So retro feeds **memory** and **backlog** back into the loop. The close is **one atomic transaction** — `pm complete`: plan → terminal status, the backlog item → `closed.md`, the plan's structured `## Deferred` block harvested into the task backlog, and the matching `current.txt` pointers cleared, all-or-nothing. Memory (durable per-task decisions/learnings) is **retro's domain — retro is its primary writer** — distinct from a plan's Post-Impl Notes. Stored per-task at `.agents/tasks/<KEY>/memory.md`, written through `pm memory <KEY> add` (lock + atomic write via ops) — **never hand-edited**.

## Current Context
- Branch: !`git branch --show-current 2>/dev/null || echo "N/A"`
- Recent commits: !`git log --oneline -5 2>/dev/null || echo "N/A"`

## Core Principle

**Hygiene over growth.** Capture only durable decisions worth recalling next session — not a transcript. Fewer, sharper memory notes beat many vague ones.

## Phases

### 1. Collect

Gather what happened in this session:

```bash
git log --oneline <range>
git diff --stat <range>
```

Resolve the active plan through the originating session. An explicit plan argument uses
`resolve-plan`; otherwise use the exact injected metadata:
```bash
root="$(git rev-parse --show-toplevel)" || exit 1
PM_SESSION_TOOL="<injected session tool>" PM_SESSION_ID="<exact injected session id>" node "$HOME/.config/ai/lib/worktree.mjs" resolve-session --root "$root" --tool "<injected session tool>"
```

If `resolve-session` returns `ok`, re-root all collection to `execution_root` and compare
from immutable `base_commit`. Capture whether `pm_loop` is true. A routing or mapping
error blocks retro; never collect or close from the caller checkout. Linked and
standalone plans both close through the CLI transaction; neither uses a direct status edit.
An unbound main session has no implicit plan: require an explicit plan rather than
consulting launcher state.
If the plan is already terminal (`done`/`dropped`), skip the close.

Account for failed or partial verification when closing the task.

### 2. Analyze

Answer these questions based on the collected data:

- What diverged from the plan (if one existed)?
- Did follow-up work emerge that should become its own backlog item? (→ `## Deferred` harvest)
- Were there decisions or gotchas worth recalling next session? (→ task memory harvest)
- Were there false starts or wasted iterations? What would have prevented them?
- Did 대협 overturn a choice? Correct the project's Principles with the `principles` skill.
- Did 대협 correct something that an earlier session was already told, or did a defect show up after
  the work was called done? Name the check that should have caught it and add it in this work.
  "Repairs that last" in `~/.config/ai/skills/backlog/references/find-work.md` gives the order to
  try. A memory note is not a repair.
- Has the repository outgrown its setup? Run `node "$HOME/.config/ai/skills/project-bootstrap/scripts/growth.mjs"`.
  It prints nothing for a small one. When it names a device, add the one line to your report that
  the file it points to describes.

Do NOT force insights. If the session was routine, say so (propose nothing beyond the close).

### 3. Resolve open choices

A request to finish covers recording the outcome and closing a verified, landed plan. Use existing
permission for commits, merges and publication within its scope. Respect holds and required checks.
Never infer permission to abandon a plan.

If 대협 asked to choose, show the requested list before applying it. Otherwise put follow-ups in the
backlog and durable decisions in the task memory without asking, and ask once only about a choice
that changes what 대협 gets. Give each option a number, its destination and its effect. Honor the
selection without asking again about the rest of the work.

### 4. Apply

Apply the authorized items. Keep any unresolved choice out of the close transaction.

**Update plan body**: Fill `## Post-Implementation Notes` with key outcomes, design pivots, and findings. A plan under `.agents/plans/` is a design artifact, **not** a task-store file, so edit it directly with `Edit`. For follow-ups, add a structured `## Deferred` block to the same plan so the close transaction harvests them into the task backlog (grammar below). Do **not** hand-edit the plan's `status:` here — the close step owns it.

CLI setup (`<id>` = the plan's frontmatter `id`). Shell variables do not outlive one Bash call, so set `pm` in every command that uses it:
```bash
pm="$HOME/.config/ai/skills/backlog/pm"
"$pm" get <id>   # resolves the owning task KEY; `"closed": false` in the output means the item is still open (linked path)
```

`## Deferred` block grammar (harvested by `complete`; ids must be fresh kebab-case — a collision aborts the whole close):
```markdown
## Deferred

- **<new-kebab-id>** — <title>
  - Priority: P2
  - Note: <one-line follow-up description>
```

**Close the loop** — pick one path:
- **Linked to a backlog item** (the pm loop — `pm get <id>` finds the item **still open** in a task backlog; `<id>` = the plan's frontmatter `id`, aligned 1:1 with the plan slug):
  ```bash
  "$pm" complete <KEY> <id> --plan <plan-path> --status done
  "$pm" complete <KEY> <id> --plan <plan-path> --status dropped --reason "<why abandoned>"
  ```
  `complete` journals plan status, item close, Deferred harvest, and the exact matching
  pointer clears in one transaction. **Do NOT hand-edit plan status or
  current.** Preconditions fail before the journal is prepared.
- **Standalone (`pm_loop:false`)**:
  ```bash
  "$pm" complete --standalone --plan <plan-path> --status done
  "$pm" complete --standalone --plan <plan-path> --status dropped
  ```
  A standalone plan has no backlog item to carry a `Reason`, so `--reason` is ignored
  here — record why it was abandoned in `## Post-Implementation Notes`. This journals the plan-only transition and performs the same exact all-worktree
  pointer cleanup. Never edit status or current directly.
- **A backlog item that never had a plan**:
  ```bash
  "$pm" close <KEY> <id> --status done --reason "<what was done>"
  ```

**Harvest durable decisions → task memory**: for each decision or gotcha worth recalling next session, write it to the task's memory store via the CLI (a separate write, outside the close transaction):
```bash
"$pm" memory <KEY> add "<note title>" --note "<one-line decision>" --date <YYYY-MM-DD>
```
This upserts (by title) `.agents/tasks/<KEY>/memory.md` through ops (lock + atomic write) — **never hand-edit it**. Surfaced in `pm next` prompts and item context.

After a close, check the plan/task state and the worktrees once, and report the output:
```bash
"$pm" validate
"$pm" worktree validate --all
```
`--all` lists in `warnings` the worktrees that finished plans left behind.
After a merge or an explicit drop, prune the plan's worktree from the main checkout without asking.
The command refuses uncommitted changes and a worktree another plan uses, but deletes ignored files
for good. List those first and move out anything that a build or an install does not recreate. Once
the commits are on the base branch, delete the plan's branch with `git branch -d` and leave one that it
refuses. Respect holds and never force either. A `done` plan still awaiting merge keeps its worktree,
and a dropped plan keeps its branch.
```bash
git -C <worktree> status --short --ignored
"$pm" worktree prune --plan <plan-path>
```

## Rules

- Never force insights from a routine session — "nothing to change, just close the loop" is a valid outcome
- Durable decisions go to **task memory** (`pm memory <KEY> add`) — never hand-edit `tasks/<KEY>/memory.md`
- The close transaction owns plan `status` and exact current-pointer cleanup for linked and standalone paths — never hand-edit them
- `## Deferred` block ids must be fresh kebab-case (a collision aborts the whole close)
- Write task memory, `## Deferred` items and frontmatter in English; the rest of a plan stays in the language it is written in
