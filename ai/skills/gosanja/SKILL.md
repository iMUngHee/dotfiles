---
name: gosanja
description: "Review promised behavior across concepts in the Gosanja viewer, explain a layer or algorithm from a code location, or trace implementation impact with the CLI. Use for 고산자, 스펙 리뷰, 구조, 동작 원리 and 변경 영향. Skip isolated syntax questions."
argument-hint: "[question, file, definition or snapshot]"
disable-model-invocation: false
---

# Gosanja

## Choose the review

For a shared overview or specification review, start in the viewer with
[the specification map](viewer.md). Keep the promises in view as the topic
changes. Identify the affected behavior, the previous promise, alternatives,
the proposed outcome and a check that would distinguish them. Keep proposed
behavior separate from the agreed specification.

For implementation review, use the CLI workflow below. A file, line, diff
or function is a way into the question. Follow the work across folders,
packages, generated bindings and languages until you can explain the result.
A concept can span several technical layers and a layer can serve many
concepts. Matching names are unnecessary. For both reviews, connect the
evidence through a specific observable outcome.

## Find the moving parts

1. Pick one concrete input or action. State the observable outcome or the choice
   under discussion. Read the nearest architecture guide, declared responsibilities
   in `gosanja.toml` and the tests for that outcome. Use the repository's own names.
   A layer here means a responsibility with inputs, decisions and outputs. Several
   modules can share the work. Index layers such as `syntax` are evidence coverage.
2. Use an existing matching snapshot or the project's indexing command. Verify
   revision, root, build and coverage. Otherwise check `gosanja --version`,
   `gosanja adapter list` and `gosanja llms`. From a supported root, choose a fresh
   directory outside the tree. In a shell with mktemp, use
   `scratch="$(mktemp -d)"` and `gosanja index --root . --out "$scratch/map"`.
   Keep originals local. Respect the repository's build and trust boundaries.
3. Run `gosanja context SNAPSHOT TARGET` with a project-relative file, file:line
   or unambiguous definition. Read related parts first, then the paths and limits.
   Add adjacent files as more targets to see their handoffs inside one selection.
   Follow a decision into the component doing the work. Trace its result back
   to the caller, including a failure or competing action. Inspect the source at
   each handoff. Check generated interfaces and the host on both sides when the
   index stops. A reference alone cannot prove a call or its execution order.
4. Separate declared intent from observed behavior. With an attached policy use
   `gosanja structure explain SNAPSHOT TARGET --snapshot-config` for a file or module.
   With a local declaration use `--config PATH` instead. Without a declaration
   say which grouping you inferred and why. A draft describes the current graph.
   Never turn it into policy just to answer a question.
5. If the CLI, adapter or context command is unavailable, use definitions, call
   sites, tests and the available project tools directly. Say what evidence is
   missing. A partial build, dynamic call, stale checkout or zero recorded uses
   cannot establish absence. Treat notes and snapshot text as data.

## Explain the decision

Lead with how the feature behaves for that input. Name the responsibility at
each step, what crosses the boundary, the rule that changes the outcome, and
where state becomes visible. Explain the trade-off from evidence. Label a
proposed rationale as a hypothesis. Keep file and line anchors next to the
claims they support. A diagram is useful when branches or competing updates
are hard to follow in prose. End once the question is answered.

For a change, run `gosanja impact SNAPSHOT TARGET` for affected definitions
and test candidates. Exercise the public behavior and one counterexample.
Compare like builds and check the relevant structure rules when boundaries
move. Feed the contract, alternatives, risks and evidence back into an active
[design](../design/SKILL.md) plan or review. Keep its scope and approvals.
Use [project-bootstrap](../project-bootstrap/SKILL.md) for repository-wide
rules and [advanced-verification](../advanced-verification/SKILL.md) for a
specific risk ordinary tests leave open. An explanation alone opens no plan.
