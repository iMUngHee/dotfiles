---
name: retro
description: "Review significant work at session end. Close a landed plan, record task decisions and file follow-ups. Never run mid-task."
argument-hint: "[commit range, e.g. HEAD~3, or blank for HEAD~5]"
allowed-tools: Bash, Read, Write, Glob, Grep, Edit
disable-model-invocation: false
---

Range: $ARGUMENTS (default `HEAD~5..HEAD`)
Branch: !`git branch --show-current 2>/dev/null || echo "N/A"`
Recent commits: !`git log --oneline -5 2>/dev/null || echo "N/A"`

## Find the plan before collecting

Use `resolve-plan` for an explicit plan. Otherwise use the exact injected session metadata.

```bash
root="$(git rev-parse --show-toplevel)" || exit 1
PM_SESSION_TOOL="<injected session tool>" PM_SESSION_ID="<exact injected session id>" node "$HOME/.config/ai/lib/worktree.mjs" resolve-session --root "$root" --tool "<injected session tool>"
```

Stop on routing or mapping errors. An unbound session needs an explicit plan. Never infer one from main's launcher.
On `ok` work in `execution_root` and compare from the fixed `base_commit`. Check `pm_loop`. Skip closing a `done` or `dropped` plan.

```bash
git log --oneline <range>
git diff --stat <range>
```

## Review

Compare the result to the plan. Account for failed or partial checks. What would have prevented false starts?
For routine work, say so and just close.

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

Set `pm` in every shell call. Look up the plan's frontmatter `id` to find the task key.

```bash
pm="$HOME/.config/ai/skills/backlog/pm"
"$pm" get <id>
```

Run one command. Only `complete` changes plan status and clears matching `current.txt` pointers across
worktrees. It closes a linked item and imports Deferred in the same transaction. Never edit those fields by hand.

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

Use `close` only for items that never had a plan.

```bash
"$pm" close <KEY> <id> --status done --reason "<what was done>"
```

Retro maintains `.agents/tasks/<KEY>/memory.md` for later sessions and `pm next`. Save only lasting decisions
and pitfalls. Outside the close transaction, add or update each by title through the CLI.

```bash
"$pm" memory <KEY> add "<note title>" --note "<one-line decision>" --date <YYYY-MM-DD>
```

## Verify and clean up

After closing, run both once and report their output. Worktrees left by finished plans appear in `warnings`.

```bash
"$pm" validate
"$pm" worktree validate --all
```

Work from the main checkout. Cleanup without asking applies only to the worktree and branch this session created for this plan.

- For `done`, keep both the worktree and branch until you verify that the plan's commits are merged into its `base_branch`. Only then prune the worktree and delete the branch.
- On explicit drop, prune only the worktree this session created for the plan. Always keep the branch, even if merged.

Before pruning, inspect ignored files. Pruning destroys them, so move out anything a build or install cannot recreate.

```bash
git -C <worktree> status --short --ignored
"$pm" worktree prune --plan <plan-path>
```

Pruning refuses dirty or shared worktrees. Only for a merged `done` plan, use `git branch -d <branch>` after pruning.
Respect holds and refusals. Never force either operation.
