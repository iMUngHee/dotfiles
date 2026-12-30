---
name: worktree
description: "Create a git worktree under .agents/worktrees/<id> on branch agent/<id>, with the pm store wired in and dependencies installed, for an isolated parallel checkout. Skip in-place edits that need no isolation."
argument-hint: "<id> [base-ref]"
allowed-tools: Bash, Read, Glob, Grep
disable-model-invocation: true
---

Create, reuse, validate, or safely prune a managed worktree through the shared engine.
Never reproduce Git-path, symlink, pointer, reservation, or cleanup logic in the skill.

Arguments: $ARGUMENTS
- `<id>`: stable kebab-case plan/item id (required)
- `[base-ref]`: explicit base branch/ref (required when intent is ambiguous)

## Setup

Resolve the repository root and use the shared engine:

```bash
root="$(git rev-parse --show-toplevel)" || exit 1
engine="$HOME/.config/ai/lib/worktree.mjs"
```

For a base on a remote, fetch it and pass the remote ref: a plain `<base-ref>` names the local
branch, which the fetch does not move. Do not silently fall back after a failed fetch. Pass a
local-only ref directly.

```bash
git fetch origin <base-ref>
node "$engine" ensure --root "$root" --id <id> --base origin/<base-ref>
```

The JSON result is authoritative and contains `base_branch`, immutable `base_commit`,
immutable `start_commit`, `branch`, `worktree`, and `execution_root`. `ensure` reuses an exact branch/path match,
creates a reservation before Git mutation, initializes the main `tasks/` and `plans/`
stores, wires only those directories into the worktree, creates a real local `state/`,
and updates Git-common excludes. A main checkout with `.agents/ROADMAP.md` or
`.agents/inbox.md`, the formats before `tasks/`, is refused before anything is written.

## Finish setup

Run dependency installation and the project baseline from the returned `execution_root`.
Prefer lockfile-based installs. A failed install or baseline is reported; never hide it.

Report:
- execution root and branch;
- base ref and 40-character base commit;
- created versus reused;
- shared `tasks/plans` and local `state` status;
- dependency result and baseline result.

## Existing plan operations

```bash
PM_SESSION_TOOL=<claude|codex> PM_SESSION_ID="<exact id>" node "$engine" resolve-session --root "$root" --tool <claude|codex>
PM_SESSION_TOOL=<claude|codex> PM_SESSION_ID="<exact id>" node "$engine" ensure-session --root "$root" --tool <claude|codex>
PM_SESSION_TOOL=<claude|codex> PM_SESSION_ID="<exact id>" node "$engine" bind-session --root "$root" --tool <claude|codex> --plan <plan-path>
PM_SESSION_TOOL=<claude|codex> PM_SESSION_ID="<exact id>" node "$engine" unbind-session --root "$root" --tool <claude|codex>
node "$engine" resolve-current --root "$root"       # launcher/checkout projection only
node "$engine" ensure-current --root "$root"        # repair the pointers of the current plan
node "$engine" assert-root --root "$root" --plan <plan-path>
node "$engine" sync-state --root "$root" --plan <plan-path>
node "$engine" validate --root "$root"
node "$engine" validate --root "$root" --all  # repository-wide ownership audit
```

The main checkout is never a plan execution target. A plan whose frontmatter records no
worktree is reported as `legacy_unmapped` and is never connected to one: save it again
through /design, or close it with `pm complete`.

Prompt adapters call `ensure-session` with a strict tool namespace and exact, unsanitized
session id. A valid binding resolves its exact canonical plan; without a binding, only a
non-main checkout whose local pointer resolves back to itself may supply plan context.
An unbound main checkout is always plan-free: its `current.txt` is launcher-only and is
never an implicit session owner. A bound plan that cannot run stays a typed failure, as does
one whose `persist` stopped midway (`reservation_pending`). Without a binding, the plan that a
checkout's own pointer names is reported only when it records no worktree (`legacy_unmapped`);
any other failure there, such as `branch_mismatch` or a deleted plan, reads as plain `unbound`.
Outside a git repository `ensure-session` answers `unbound` with reason `not_a_git_checkout`,
so the adapter shows the plain unbound block; `resolve-session` still fails there. Direct
`resolve-session` and `resolve-current` remain physically read-only.

Session binding files are ephemeral and private. Their identity is the strict tool,
canonical-main-root digest, and exact-session-id digest; bindings for the same session in
two repositories cannot share a file or lock. Binding loss returns `unbound`, never a
launcher fallback. `ensure-session` prunes only the exact stale binding after rechecking
its bytes under the per-binding owner lock.

## Cleanup

Use explicit lifecycle commands. Cancellation removes only a clean, commit-free,
unowned provisional worktree. Terminal prune refuses a dirty/current/mismatched target
and keeps the branch.

```bash
node "$engine" cancel-provisional --root "$root" --id <id>
node "$engine" prune --root "$root" --provisional --id <id>
node "$engine" prune --root "$root" --plan <terminal-plan-path>
```

`validate` lists clean provisional reservations separately and fails on abandoned
dirty/committed/current/missing worktrees, incomplete ownership handoffs, invalid
mappings, and orphan reservation stage/temp artifacts. With `--all` it also lists in
`warnings`, without failing, each worktree that a finished plan left behind:
`finished_plan_worktree` can be pruned once its branch is merged, and
`finished_plan_worktree_reused` is on another branch, which prune refuses.

Provisional prune is the same safe operation as cancellation; it never removes a current, dirty, committed, or
plan-owned worktree. Untouched detection compares HEAD with reservation `start_commit`
(`base_commit` only for legacy reservations). Terminal prune derives the branch/worktree from a `done` or
`dropped` plan under the PM lock; a caller-supplied terminal flag is never trusted.

Never call `git worktree remove --force` by default. `--force` is explicit-user-only.

## Rules

- Do not create managed worktrees outside `.agents/worktrees/`.
- Do not hand-edit `.agents/tasks`, plan mappings, reservations, or current pointers.
- Prompt hooks route through `ensure-session`; the Claude hook also calls `resolve-session` and
  `bind-session` when a conversation continues under a new session id, to carry its binding over.
  Hooks never invoke raw topology or lifecycle commands.
- **Sandbox**: only when a sandbox is on and blocks a write, Claude uses
  `dangerouslyDisableSandbox`; Codex needs a workspace-write session that includes
  `.agents/worktrees`.
