---
name: principles
description: "Set up or revise the goals and principles by which agents decide for 대협 in one project, drafted from its own records and kept short in its AGENTS.md. Use for 원칙 or 목표, when the same kind of choice keeps coming back to 대협, or when 대협 overturns a decision. Skip structure and coding rules (project-bootstrap) and one task's plan (design)."
disable-model-invocation: false
---

# Principles

Find out what 대협 picks here when two options would both work, and what counts as success. The
answers differ by project, so derive them; do not copy a general list or another project's.

## What you leave behind

`## Goals` and `## Principles` in the project's `AGENTS.md`, with a `CLAUDE.md` that says
`@AGENTS.md`, so that every session reads them without being told. Where the repository builds these
files, edit the source. Both sections together stay within about 40 lines.

- **Goals**, most important first: what 대협 would see when it goes well, today's value, the value to
  reach and how to measure it. Give a subsystem its own goal only when it can pull against the whole.
- **Principles**, opening with this line: "When options both work, choose by these and name the line
  that decided. When 대협 overturns a choice, change the line in the same work."
  - *Trade-offs*: `X over Y`, and when it turns around.
  - *Defaults*: what to do when nobody has said.
  - *Never*: each ending in `[check: <the file that rejects it>]`, or `[unchecked: <who looks for
    what>]` where no machine can tell.

## 1. Collect

Read only this project's records: its transcripts (`~/.claude/projects/<path with dashes>/`, and the
Codex sessions started in it), commits and reverts, issues, plans and task memory. Look for

- choices between options, above all those against the recommendation;
- corrections, remarks made twice, work thrown away or redone;
- questions that stopped the work and were answered with "you decide".

Note the date and place of each. Before drafting, set about ten past choices aside for step 4.

## 2. Keep few

A candidate stays only when

- two separate occasions show it;
- a capable model would choose otherwise, or a mistake would be expensive;
- a sensible person could want the opposite. "Write good tests" decides nothing.

What a machine can decide becomes a type, a test, a lint or a hook instead of a line. Prove that it
rejects the past mistake.

## 3. Ask where it splits

Ask only about records that contradict each other and goals that no record gives: up to four
questions at once, each a concrete case of this project ("10 ms, but half the throughput: take it?")
with your recommendation first. Leave what stays unanswered out of the file.

## 4. Write and check once

Write the sections and show 대협 the lines with their evidence. In a public repository the file holds
general sentences only: no quotes, private project names or personal details.

Then give the choices you set aside, without the answers and recommendations, to one fresh session
that has the file and one that does not. A line that changed no answer can go; an answer both missed
shows what is still unwritten. Do not repeat the check until the file has changed in substance.

## Afterwards

- **A choice the file covers:** decide, do it, and name the line in the report.
- **A new idea:** hold it against the goals first. If it survives, read the primary source or build
  the cheapest throwaway that could prove it wrong, and only then build it.
- **Not covered:** choose and say so when it can be undone; ask when it cannot.
- **대협 overturns a choice:** narrow, reverse or delete the line in the same work. If the file already
  said it, text was not enough: build the check.
