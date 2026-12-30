---
name: backlog
description: "Find what to work on next. List, add, assign or close backlog items."
argument-hint: "list [--task KEY] | next [id] | get <id> | add <id> <title> --task KEY | claim KEY id session | owner KEY id session|-"
allowed-tools: Bash, Read, Write, Edit, Glob, Grep, AskUserQuestion
disable-model-invocation: false
---

$ARGUMENTS

Each task in `.agents/tasks/<KEY>/` groups items. Design owns plans. Retro closes landed work
and saves decisions.

## Running pm

Set `pm` in each shell call. Run from the project or override its root with `PM_ROOT`.

```bash
pm="$HOME/.config/ai/skills/backlog/pm"
"$pm" list
```

For “what's next”, use `list` or `list --task KEY`. Show eligible items in order with owners,
explain dependency or earlier Order blockers and mention the inbox. Let the user choose.
Check ownership before starting. For a given id, `get <id>` shows context and `next <id>`
prepares a prompt. See [commands](references/commands.md) for handoff and lifecycle.

For “뭐 하면 좋을까” or similar requests for ideas, follow [finding work](references/find-work.md)
even with an empty list. Offer about three candidates with evidence.

## Editing

Read freely. Write only on explicit request or an authorized lifecycle step. Use `pm` for all
task writes. Keep task files out of git. Write single-line English values except quoted triggers.
Put long text in the plan.

- `task create KEY` starts a task. Use project-wide unique kebab-case ids. Never reuse closed ids.
- `add <id> <title> --task KEY [--owner SESSION]` adds an item. Substitute `--inbox` for `--task KEY`
  to await triage.
- `claim KEY <id> SESSION` fails if someone else holds it. `owner KEY <id> SESSION` replaces
  the holder, `-` clears it. `list --json` omits unassigned owners. Assignment neither locks
  nor selects a plan.
- `close KEY <id> --status done|dropped --reason <text>` ends unplanned work. Use `complete`
  for linked plans.
- Run `validate`. For C17 have a human move stranded text into a field or plan and revalidate.
  See [storage and recovery](references/store.md).

## Session binding

Copy metadata exactly from the injected session-routing block. Never invent either value.

```bash
PM_SESSION_TOOL="<injected session tool>" PM_SESSION_ID="<exact injected session id>" "$pm" persist <KEY> <id> <plan> --title "<title>"
PM_SESSION_TOOL="<injected session tool>" PM_SESSION_ID="<exact injected session id>" "$pm" select --plan <plan>
```

Only `session_binding: bound` confirms agent handoff. On
`session_binding: unbound (<typed reason>); do not retry persist` or the equivalent for `select`,
report and stop. The write committed but routing failed. Only explicit launcher callers
claiming no agent session may accept `session_binding: not_requested`.
