---
name: backlog
description: "Find what to work on next. List, add, assign or close backlog items."
argument-hint: "list [--task KEY] | next [id] | get <id> | add <id> <title> --task KEY | claim KEY id session | owner KEY id session|-"
allowed-tools: Bash, Read, Write, Edit, Glob, Grep, AskUserQuestion
disable-model-invocation: false
---

Each project keeps work in `.agents/tasks/<KEY>/`. A task groups items. Each item has a
unique id across the project. Design owns plans and retro records completed work and decisions.

$ARGUMENTS

## Running pm

Run this from the project. Set `pm` in each shell call. `PM_ROOT` overrides the repository.

```bash
pm="$HOME/.config/ai/skills/backlog/pm"
"$pm" list
```

When asked what to do next, run `list`, or `list --task KEY` for one task. Show eligible items in order, including owners.
Explain any blocked work using its dependency or earlier Order. Mention untriaged inbox
items. Leave the choice to the user. For an explicit id, use `get <id>` for context or
`next <id>` for a kickoff prompt. Check the owner before starting another session's work.
See [commands](references/commands.md) for handoff, dependencies and lifecycle operations.

## Suggesting work

"What is next" asks for the list. "What would be worth doing" ("뭐 하면 좋을까") asks for more, even when
the list is empty: follow [finding work](references/find-work.md) and offer about three candidates with evidence.

## Editing

Read freely. Write only for an explicit request or an authorized lifecycle step.
Use `pm` for every write. Keep values on one line and store long prose in the plan.
Write in English except for quoted triggers. Keep task files out of git.

- `task create KEY` creates a task. Use a globally unique kebab-case item id.
- `add <id> <title> --task KEY [--owner SESSION]` adds an item. Use `--inbox` instead of
  `--task KEY` for an idea awaiting triage.
- `claim KEY <id> SESSION` takes an item for your session and fails if another holds it.
  `owner KEY <id> SESSION` replaces the holder. Use `-` to clear it.
  `list --json` omits `owner` when unassigned. Assignment does not lock or select a plan.
- `close KEY <id> --status done|dropped --reason <text>` closes an item without a plan.
  Use `complete` for a linked plan. Never reuse a closed id.
- `validate` checks the store. See [storage and recovery](references/store.md) for errors.
  For C17, have a human move the stranded text to a field or a plan, then validate again.

## Session binding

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
