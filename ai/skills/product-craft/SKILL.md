---
name: product-craft
description: "Design and build pages, dashboards, apps, desktop, mobile and terminal UIs and decks. Use for visual fixes, new UI, redesigns, UX/UI audits and design-contract.md. Check the whole product for the problem an example shows. Skip edits without UI decisions, PR review and feature verification."
argument-hint: "[audit] [surface request]"
disable-model-invocation: false
---

# Product Craft

Make the surface the owner would have asked for if they had time to specify it: it looks like
a current, well-made product of its kind, every object on it can be handled the way people
expect, and nothing on screen is misaligned, clipped, or inconsistent.

Task: $ARGUMENTS (if empty, infer the surface and outcome from the request)

## Scope before depth

An example names a problem. Respect explicit limits. Otherwise trace the same role through
the product's routes, menus, states and component callers, including separate implementations.
Turn the complaint into a check that fails on the example. For spacing, measure from the
group's own edges to its contents and between items, even inside another group.

For an existing UI, capture every in-scope screen before choosing depth, including those that
open on a click or hover. Measure them as `references/review.md` says. Check equal values too,
since the same defect can recur everywhere. Record missed states.
For a UI audit use **Audit mode** below.

## Depth

Pick the lightest that fits the work across all instances and say which.

| Depth | When | What runs |
| --- | --- | --- |
| Touch-up | One correction wherever it applies | Experience check for affected objects, build, review by operating the changed parts |
| Screen | A new or reworked screen inside an existing product | Whole loop, materials limited to what the product does not already settle |
| App | New product, multi-screen flow, or redesign | Whole loop |

At Touch-up and Screen depth keep the product's palette, accent and typeface, and take only
structure, density and component shape from references. Fix confirmed instances together. Change a
shared value only if it fits every consumer. Leave unrelated redesigns as proposals.

An existing `design-contract.md` is evidence at every depth. Read the nearest one first, keep what
it settles, and write new entries in the lean form of `references/contract.md` without rewriting
its older sections.

## Official design guidance

At every depth, including Touch-up and Audit mode, read `references/guidelines.md` before
designing or judging the surface. Open official guidance from **another design system chosen
for the user's problem** as well as the **target platform**. Use both to challenge the design
and check the result. For a touch-up, limit both inquiries to the affected pattern.

## The loop

Read a reference file when a step names it, not before. End each of steps 1–4 by writing its result
into `design-contract.md` before the next begins: the build and the review are checked against it.

### 1. Frame

State in a few lines the medium (web, desktop, mobile, terminal, CLI output, deck, print), the
toolkit, the kind of app, who uses it and for what, and the depth. Read `references/media.md` for
the medium and find the **host ceiling**: what this toolkit or host cannot draw (no custom colours,
no blur, fixed pane width, no font weight). If it makes the requested quality impossible, say so now.

Then find **what the owner has already said** about this surface and others like it: the
contract's Decision Log, the project's notes, and their own prompts in the tools' histories
(`~/.claude/history.jsonl`, `~/.codex/history.jsonl`). Read the prompts through instead of searching
for a word; people write "why is this here", not "UI". Copy every remark that would apply here
into Product Context, in their words (their meaning in a public repository) and without anything
private. Each is an answer: follow it, never ask it again, and reread the list before showing
anything.

### 2. Materials — `references/materials.md`

Before any layout or colour decision, collect captured **references** (real products of the same
kind and medium), a **design system or component library** when the stack has one and the
project does not, and an **inventory of every asset** the surface needs, each with a source.

### 3. Experience — `references/experience.md`

Aim first, check second. Before any screen has a name, set **a goal for the person using it** that
looks out of reach and can be checked on the build, argue against it once, and design the answer
that reaches it. Then find what that answer left out with an **object × action matrix**,
**journeys** that can be replayed on the build, the **states** of each screen, and the **component
baselines** (`references/component-baselines.md`) for every component kind in use. A filled cell
that works against the goal is a gap.

List choices made without the owner under **Decided for you** as described in Reporting.
Keep them provisional.

### 4. Direction — `references/interface.md`

Turn the materials into one committed look. Choose system styles and concrete values for palette,
type, radius, spacing, density, icons and motion, each with its source.
Use the journeys to settle the controls, messages and transitions each screen needs, and check
the design against every recorded path before building.

- **Owner present** → critique and fix two or three candidates yourself, then show them on
  the board, which brings the owner's answer back as data. One remark from them stands for
  every place with the same problem.
- **Owner away** → see *When the owner is away*.

### 5. Build — `references/build.md`

Build from the contract: the library's components, the agreed styles and values, every asset in the
inventory, every `yes` cell and every state. When a toolkit skill is installed for the stack, load
it before writing UI code and follow it on toolkit facts.

### 6. Review — `references/review.md`

Repeat the checks on affected screens with full-size, realistic data. Operate each changed part
and show what happened. A fresh reviewer explains each screen and control and judges the build
beside the best of its kind and its predecessor. Fix and repeat to the stopping rule in `review.md`.

## When the owner is away

Delegation ("do it your way", "I'm away") changes who picks. It is not permission to skip a step.

1. Do the materials and the experience work in full.
2. Pick the reference that best matches what the owner has said about their taste, in this request
   or in the project's contract and history. When their words point nowhere, pick the most
   accomplished reference, not the safest one.
3. Build that one direction properly instead of several mocks nobody will look at.
4. Leave the captured references and the built result on the board (`references/interface.md`),
   so the owner can redirect with one sentence.
5. Record in the contract's Decision Log what you chose, from which reference and why, and which
   references you left. Include the choice in **Decided for you** (see Reporting).

## What to record

`design-contract.md` holds what the next agent needs in order to continue the surface without
re-deriving it. Template and rules, including when not to write one: `references/contract.md`.

## Audit mode

Use the official guidance above and run steps 3 and 6 read-only. Check the matrix, journeys and
baselines. Leave the project and the contract unchanged. Keep necessary captures and tiles in a
temporary directory outside the project and discard them after the review. Return findings only in
the reply, ranked by impact on the user, each with evidence and a proposed fix. Wait for a separate
request before applying fixes.

## Working with other skills

- **A technical plan**, when the change spans files or needs architecture, comes after the
  contract. It cites the contract's path and turns each journey and required matrix cell into a
  success criterion. The final check of the finished feature replays the journeys.
- **Toolkit skills** (for example a WinUI skill) own toolkit facts: which control, which API,
  which pitfalls. This skill owns what the surface should be and whether it turned out well.
  Follow the platform conventions in `references/guidelines.md` when resolving conflicts. Where
  the platform leaves the look open, preserve the direction and verify keyboard operation,
  accessibility and contrast themes even when the toolkit needs custom work.
- **`impeccable`** (vendored; web and native iOS/Android) may run steps 4–5, and its `critique` or
  `audit` adds evidence to step 6 and Audit mode. Invoke it once steps 1–3 are in the contract.
  Steps 1–3 and 6 still run here, and its direction candidates start from the step 2 references.
  Name `design-contract.md` explicitly as the project's context when invoking it:
  - Read `## Product Context` and `## Surface Type & Craft Profile` where it would read
    `PRODUCT.md`, and `## Visual System`, `## Component Rules` and `## Do / Don't` where it
    would read `DESIGN.md`. Do not run its `init` or `document`; when its context loader
    reports those files missing, answer from the contract.
  - Write the direction and surface mode it settles into the contract (`## Visual System`,
    one Decision Log line), not into `.impeccable/surfaces/` briefs or a new `DESIGN.md`.
  - A `PRODUCT.md` or `DESIGN.md` that already exists, at the root of the project or repository, in
    `.agents/context/` or in `docs/`, is evidence like an existing contract. Read it, and change it
    only when the owner asks.

## Reporting

In Audit mode, lead with findings ranked by impact on the user. For build work, show
the build and its reference comparison first when available, followed by **Decided for you**
and any remaining findings or gaps in review.
