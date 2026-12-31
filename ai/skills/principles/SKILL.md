---
name: principles
description: "Derive project goals and principles from local decisions. Use for 목표, 원칙, recurring choices or reversals by 대협. Leave structure and coding to project-bootstrap and single plans to design."
disable-model-invocation: false
---

## Evidence

Use only this project's Claude transcripts (`~/.claude/projects/<path with dashes>/`), Codex sessions,
commits, reverts, issues, plans and task memory. Note dates and sources for choices (especially against
advice), corrections, repeated remarks, discarded or redone work and decisions handed back to agents.
Reserve about ten past choices for the comparison before drafting.

Keep a principle only with evidence from two occasions and a reasonable opposing view.
Keep it only if a capable model might choose differently or a mistake would cost dearly.
Where possible use a type, test, lint
or hook instead and show it rejects the past mistake.

Ask only about conflicting records or missing goals. Give up to four concrete project cases at once,
recommendation first. Omit unanswered choices.

## Write and compare

Keep both sections together within about 40 lines in `AGENTS.md`. Have `CLAUDE.md` import it with
`@AGENTS.md`. Edit sources for generated files. In public files omit quotes, private project names
and personal details.

- `## Goals` in priority order. Give the visible outcome, and a number only if it is a fixed limit or
  an automated check keeps it current. Separate a subsystem only if its goal can conflict with the
  whole.
- Open `## Principles` with “When options both work, choose by these and name the line that decided.
  When 대협 overturns a choice, change the line in the same work.”
  Give trade-offs (`X over Y` and when to reverse) and defaults when unspecified. Say what to do, and
  prohibit only what cannot be put as an action.
  End each prohibition with `[check: <file that rejects it>]`. Use `[unchecked: <who checks what>]` only when no automated check can decide it.

Show 대협 the lines and evidence. Give the reserved cases without answers or recommendations to two
fresh sessions, one with the file and one without. Drop lines that changed no answer if unnecessary.
Look for omissions where both missed. Repeat only after substantive edits.

## Use

- Decide covered cases and cite the deciding line. For uncovered ones, act and disclose reversible
  choices. Ask and wait for approval before irreversible ones.
- Test ideas against the goals. For survivors, read the primary source or try the cheapest disposable
  experiment that could disprove them before building. Accounts that repeat one source count once.
- When 대협 reverses a choice, narrow, reverse or remove the rule now. If it already covered the case,
  add the check.
