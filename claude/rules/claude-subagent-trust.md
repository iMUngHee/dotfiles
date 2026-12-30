# Subagent Trust

Two kinds of subagent, two trust models:

- **Fresh** (`general-purpose`, `pre-commit-verifier`, `reviewer`, `verifier`, any `.claude/agents/*` type): loads the CLAUDE.md hierarchy and rules, but no session history and none of the files you read. `Explore` and `Plan` skip CLAUDE.md too.
- **Fork** (`subagent_type: "fork"`): inherits this conversation and runs on the session model; `model` overrides are ignored. Use it when the task needs what was decided here; use a fresh agent when it needs a clean or cheaper context.

## When to Dispatch

Only for a specialized agent — `pre-commit-verifier` (pre-commit scan), `reviewer` (/code-review), `verifier` (/verify), `Explore` (read-only codebase mapping) — or to fan out 3+ genuinely independent items.

**Pre-commit scan** → `pre-commit-verifier`, with the output of `git diff --cached --name-only` and a short summary of the change. Only when the session-routing block holds a validated active plan, add `validated_plan_status: active` and `validated_plan_path` as an absolute path: the block's path is relative to the main checkout, not to the execution root. On a FAIL for sensitive information, stop and ask 대협 before committing; report a WARN and go on.

**Read-only investigation** → `Explore` (no Edit/Write tools). Any other type can change files even when told not to, through Bash if not Edit/Write — compare `git status` and the diff from before and after. Revert only a change you can attribute to the agent; leave anything else in place and report it, since the user and other sessions edit the same tree.

## Parallelize

Only with 3+ independent failures in different subsystems, no shared state. Not when failures may be related or agents would edit the same files.

## Before

Define exact scope (files, lines, change-vs-flag); state what NOT to modify; for `Explore` and `Plan`, include the project rules they need in the prompt.

**Context sufficiency** — a fresh agent knows nothing of this session, and its single biggest failure mode is missing context. Package into the prompt: the goal, the relevant files/paths, the facts it cannot observe (decisions made this session and why), constraints/rules, the expected output shape, and how deep to verify. Err toward over-including — an under-briefed subagent makes confident wrong moves. A fork already has all of this; give it only the delta.

## After

Cross-verify research-only claims (separate tool/web). Subagent reports may be incomplete — especially "no issues found."
