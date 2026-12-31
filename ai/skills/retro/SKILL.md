---
name: retro
description: "Review significant work at session end. Close a landed plan, record task decisions and file follow-ups. Never run mid-task."
argument-hint: "[plan, commit range or unplanned item]"
allowed-tools: Bash, Read, Write, Glob, Grep, Edit
disable-model-invocation: false
---

$ARGUMENTS

## Choose the scope

Set `pm="$HOME/.config/ai/skills/backlog/pm"` in each shell call.

For an explicitly named item that never had a plan, follow [backlog](../backlog/SKILL.md#editing).
Confirm `"$pm" list --json` shows `"plan": null` for that item. For verified, landed work, run
`"$pm" close <KEY> <id> --status done --reason "<what was done>"`, validate and stop.

Use `resolve-plan` for an explicit plan. Otherwise use the exact injected session metadata.

```bash
root="$(git rev-parse --show-toplevel)" || exit 1
PM_SESSION_TOOL="<injected session tool>" PM_SESSION_ID="<exact injected session id>" node "$HOME/.config/ai/lib/worktree.mjs" resolve-session --root "$root" --tool "<injected session tool>"
```

Stop on routing or mapping errors. Never infer a plan from main or treat a failed lookup as unplanned work.
An unbound session needs an explicit plan. Verify [session binding](../backlog/SKILL.md#session-binding) before writes.
In `execution_root`, substitute the fixed `base_commit`. An explicit range replaces `<base_commit>..HEAD`.
Check `pm_loop`. Never reclose a `done` or `dropped` plan.

```bash
git log --oneline "<base_commit>..HEAD"
git diff --stat "<base_commit>..HEAD"
```

## Review

Compare the result to the approved criteria. Account for failed or partial checks. What would have
prevented false starts? Name the test that keeps each behavior users or callers will rely on. Without
one, or a reason none can exist, the plan is not done. Where the repository keeps feature contracts,
finish them by its process. For routine work, say so and just close.

- If 대협 reversed a choice, use `principles` to correct the project rule.
- On a repeated correction or a defect found after completion, name and add the missing check now.
  Follow “Repairs that last” in `~/.config/ai/skills/backlog/references/find-work.md`. A note alone cannot fix it.
- Run `node "$HOME/.config/ai/skills/project-bootstrap/scripts/growth.mjs"`. If it names a device,
  report the line specified in the file it points to.

A request to finish covers recording results and closing verified, landed work. Use existing authority
to commit, merge and publish. Honor holds and checks. Drop a plan only with 대협's explicit permission.

File follow-ups and durable decisions directly unless 대협 asked to choose. Then show the list
and wait for the choice before applying it.
Otherwise ask only about choices that change the result. Ask once, numbering options with their destination
and effect. Apply the selection and keep unresolved choices out of the close.

## Record and close

Edit the plan body directly. Record results, changes of direction and findings in `## Post-Implementation Notes`.
Put follow-ups in the same plan under `## Deferred`.
Keep the plan's language except for English frontmatter, task memory and deferred items.
Use fresh kebab-case IDs. A collision aborts the whole close.

```markdown
## Deferred

- **<new-kebab-id>** — <title>
  - Priority: P2
  - Note: <one-line follow-up description>
```

For linked plans, use the frontmatter `id` to find the task key.

```bash
"$pm" get <id>
```

Use one `complete` command to change status, clear matching pointers, close a linked item and
import Deferred. Never edit those fields by hand.

For a linked plan, confirm the item is open (`"closed": false`).

```bash
"$pm" complete <KEY> <id> --plan <plan-path> --status done
"$pm" complete <KEY> <id> --plan <plan-path> --status dropped --reason "<why abandoned>"
```

Standalone (`pm_loop: false`). Put any reason for dropping it in the notes. The CLI ignores `--reason` here.

```bash
"$pm" complete --standalone --plan <plan-path> --status done
"$pm" complete --standalone --plan <plan-path> --status dropped
```

For a linked task, save lasting decisions and pitfalls by title for `pm next`.

```bash
"$pm" memory <KEY> add "<note title>" --note "<one-line decision>" --date <YYYY-MM-DD>
```

## Verify and clean up

After closing, run both once and report their output. `warnings` names worktrees of finished plans.

```bash
"$pm" validate
"$pm" worktree validate --all
```

Work from the main checkout. Clean up without asking only what this session created for this plan: its first
`ensure` answered `created`. Leave any other and say so.

- For `done`, keep worktree and branch until you verify that the plan's commits are merged into its `base_branch`. Then prune the worktree and run `git branch -d <branch>`.
- On drop, prune only the worktree and always keep the branch, even if merged.

`"$pm" worktree prune --plan <plan-path>` refuses a dirty or shared worktree, and names the ignored files it would
destroy. Move out what a build or install cannot recreate, delete the rest and retry. Respect holds and other refusals. Never force.
