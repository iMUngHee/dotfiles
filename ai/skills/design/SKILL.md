---
name: design
description: "Plan the implementation of multi-file changes, architecture decisions, or ambiguously scoped work before code is written; the plan node of the pm loop. Skip single-file fixes, renames, and small refactors with clear scope."
argument-hint: "[task description | handoff | continue]"
allowed-tools: Bash, Read, Write, Edit, Glob, Grep, Agent, Skill
disable-model-invocation: false
---

Save the plan as a draft, review it, and obtain one approval for the whole plan.

Task: $ARGUMENTS (if empty, ask the user)

When the argument is exactly `handoff` or `continue`, read `references/resume.md` and follow it
instead of the steps below. Any other argument, also one that contains these words, is a task
description.

## Rules

- **One approval, after the review.** The draft, its worktree, its review notes, an optional mockup
  and what the commands of step 5 change under `.agents/` are part of planning: write them without
  asking. Write nothing else before the approval.
- **Approval is 대협's answer to the plan you presented in step 7**: `승인`, `approve`, or a go-ahead
  such as "구현해", "최대한 작업해" or "ㄱㄱ". A reviewer's `APPROVED`, silence, and work that looks finished
  are not, nor is the request that started the design unless it says to go on without asking.
- **Implement only an `active` plan**, in its execution root.
- **Change a plan's status only with the commands in step 7 or `/retro`**, and say so: "✅ status: draft → active".
  A plan is `draft` when saved, `active` once approved, and ends as `done` or `dropped`. Only `/retro`
  sets `done`; no reply such as `완료` does.
- **Check off each step with `"$pm" plan-step check <plan> <N>` as soon as its PASS output is there**,
  one at a time. `"$pm" plan-step uncheck <plan> <N>` takes a wrong check back.
- Edit the body of a saved plan in place. Never hand-edit its `id`, `status`, `pm_loop`, `base_branch`,
  `base_commit`, `branch` or `worktree`, nor tasks, reservations or `current.txt`.
- Replies act on the plan bound to this session. In an unbound session treat them as conversation
  unless 대협 names a plan; never take one from main's `current.txt`.
- Frontmatter is English, without `#` comments. The body may be Korean.
- `pm` is `$HOME/.config/ai/skills/backlog/pm`. Shell variables do not outlive one Bash call, so
  set it in every command that uses it.

## New or changed screens

`product-craft` comes first when the request brings a new or materially changed client surface. It
settles the references, the direction, the object × action matrix and the journeys in
`design-contract.md`. A routine change with no UX or visual decision needs no contract.

With or without a contract, plan the technical change here when it meets this skill's own trigger, as
every expected change of three or more files does. With a contract:

1. Name the contract's repo-relative path in the plan's Decisions. The contract stays the authority
   on what the surface is and how it looks. The plan says how the change is built and verified, and
   never restates or amends the contract.
2. Turn every journey in the contract, and every matrix cell marked `yes` that this change must
   deliver, into a success criterion with a concrete observable. Add one that the `product-craft`
   review of the built surface ends with nothing open above polish.
3. Return a missing or contradictory design decision to `product-craft`. Do not invent it here.

## Steps

### 1. Open the execution root

Settle a kebab-case id and the base ref before reading project code. A backlog item brings its id;
otherwise choose one that is not taken. An explicit base decides; otherwise use the current branch
when that is unambiguous.

```bash
repo_root="$(git rev-parse --show-toplevel)" || exit 1
git -C "$repo_root" fetch origin <base-ref> || exit 1
node "$HOME/.config/ai/lib/worktree.mjs" ensure --root "$repo_root" --id <id> --base origin/<base-ref>
```

A plain `<base-ref>` names the local branch, which the fetch does not move. Pass it only for a
base that exists only locally or whose local commits the remote does not have yet. When both
sides have commits of their own, ask which one to start from.

Announce the returned status, base ref and commit, branch and execution root. Then read the project
instructions (`CLAUDE.md` or `AGENTS.md`) of that root, and run all later file, Git, build and test
work there. Stop on an unclear base, a store conflict, an `unsupported legacy store`, or an occupied
branch or path; never guess or fall back to main.

### 2. Read what exists

- Follow the repo's feature contract process where present.
  With `cycles.yaml`, read [the protocol](https://github.com/iMUngHee/cycles/blob/main/docs/protocol.md).
- Search earlier plans by `description:` in `.agents/plans/*.md`.
- Read `"$pm" list` or `"$pm" get <id>` for the note, task and memory.
- Find every use of the pattern you are changing. Cover them all.
- What a change to shared code can reach, when a search stops at names that many places share. Where
  gosanja is installed and the root has a Go, Rust or TypeScript project, in one command:
  `map="$(mktemp -d)" && gosanja index --root . --out "$map" && gosanja impact "$map" <name | path:line>`.
  Read its answer as candidates to check, together with its last section. No recorded use is no proof
  that the code can go. Delete the map afterwards.
- What the repository has outgrown: `node "$HOME/.config/ai/skills/project-bootstrap/scripts/growth.mjs"`.
  When it names a device, add to your report the one line that the file it points to describes.

### 3. Settle the direction

- Order subsystems by dependency and risk. Ask only if the order changes what 대협 gets.
- Could an input, concurrent step, retry or recovery break a costly promise the tests miss?
  Even in a small project, use [advanced-verification](../advanced-verification/SKILL.md#when-choosing-a-method)
  to decide what to propose in this plan.
- When the change is hard to undo or could go in several directions, ask up to three questions before
  planning, one at a time: each follows from the last answer and starts with the answer you
  recommend. Ask only what step 2 did not answer.
- Compare two or three approaches by how they work and what they cost, and plan the one that the
  project's Goals and Principles (`AGENTS.md`) favor, naming the line that decided. The others go
  into the plan with what would change the choice, so that 대협 can still pick one of them.
- Try to prove the chosen approach wrong before planning on it: name the assumption it would fall
  with, and check that one in the primary source or with the cheapest throwaway.

### 4. Write the plan

Put what 대협 is most likely to overturn first (data model, interfaces, anything a user sees) and
mechanical work last. Use these sections in this order:

- **Goal**: the result 대협 would notice. For improvement work, the value measured now and a target
  that looks out of reach.
- **Approach**: the chosen approach, the others with the reason against each, and the files to
  create, modify and test with what each is for. Show a before/after sketch of every non-trivial
  change; an edit described in prose cannot be reviewed.
- **Decisions**: what 대협 decided, quoted, and apart from it what you read into those words or chose
  yourself.
- **Verifiable Success Criteria**: conditions of the goal, to check after implementation.

  | Condition | Proof command or observable | PASS condition |
  | --- | --- | --- |

  A command that can pass before the change exists proves nothing. For behavior users or callers will
  rely on, name the test that keeps it after this plan closes. Add a row, or say why not, for up to
  five inputs or states the request implies that no row covers. Mark rows only 대협 can judge, such as
  taste. Do their work like the rest and report them as 대협's to judge, without holding the close.
  Of these rows, explain in full only the marked ones and those 대협 asked to understand. For the
  others the result is enough.
- **Risks**: what could break or be misread, and what limits it.
- **Implementation Steps**: each one as `- [ ] N. <step> — PASS: <output>`, numbered from 1. Saving
  refuses a step without its number.
- **Post-Implementation Notes**: empty; `/retro` fills it.

When prose cannot show a layout, a state machine or a data shape, link one self-contained HTML mockup
kept beside the plan.

### 5. Save the draft

Start the plan with this frontmatter. The base, branch and worktree are what step 1 returned.
`pm_loop: true` links the plan to a backlog item of an existing task. Use `false` for work that
belongs to no task; such a plan is standalone.

```yaml
---
id: <the id of step 1>
title: <English title, ~80 chars>
description: <English summary in 1-2 sentences, ~150 chars, for searching>
date: YYYY-MM-DD
status: draft
pm_loop: true
base_branch: <base_branch>
base_commit: <base_commit>
branch: <branch>
worktree: <worktree>
---
```

Hand the text to the engine; it writes `.agents/plans/YYYY-MM-DD-<id>.md`, not you:

```bash
repo_root="$(git rev-parse --show-toplevel)" || exit 1
node "$HOME/.config/ai/lib/worktree.mjs" stage-plan --root "$repo_root" --id <id> --input - <<'PLAN'
<complete plan>
PLAN
```

Then save it, with the session tool and exact session id from the current prompt's session-routing
block. Never replace either value with a default or a cleaned-up form.

```bash
pm="$HOME/.config/ai/skills/backlog/pm"
PM_SESSION_TOOL="<injected session tool>" PM_SESSION_ID="<exact injected session id>" "$pm" persist <KEY> <id> ".agents/plans/YYYY-MM-DD-<id>.md" --title "<plan title>" &&
  "$pm" archive-plans
```

A standalone plan takes this form of `persist`:

```bash
pm="$HOME/.config/ai/skills/backlog/pm"
PM_SESSION_TOOL="<injected session tool>" PM_SESSION_ID="<exact injected session id>" "$pm" persist --standalone --id <id> --plan ".agents/plans/YYYY-MM-DD-<id>.md" &&
  "$pm" archive-plans
```

- An item from the inbox needs a task first: `"$pm" triage <id> <KEY>`.
- `persisted_parked` means that main meanwhile selected another plan. This one is saved all the same;
  `"$pm" select --plan <plan>` selects it later.
- `session_binding: unbound (<reason>); do not retry persist` means that the plan is saved but this
  session is not bound to it. Report that and stop.
- Leave another draft or active plan alone. It stays in its own worktree.
- `archive-plans` moves done and dropped plans whose file name is 30 or more days old to
  `.agents/plans/archive/`. Report what it moved.

### 6. Have it reviewed

Before step 7, review every high-risk or multi-file draft unless 대협 declines. When delegation
is authorized, have a separate read-only agent compare the saved draft with the request,
constraints and success criteria. Ask for a concrete failure case for each finding. If delegation
is unavailable or unauthorized, do the check yourself and label it a self-review. Report any
required independent review still missing, and why.

Verify findings against the project and correct the draft. A `high` finding would miss a success
criterion, lose data, break a contract or cost much to undo. Only that asks for another round. It
checks the answer, looks only at what changed since the last one, and holds it against the constraints
and success criteria it touches. The third round is the last unless 대협 asks for more. Its end settles
nothing: a `high` finding the draft cannot answer needs 대협. Record each round's reviewer, findings,
changes and unresolved risks under `## Plan Review Loop`. Record `SKIP` and the reason only for a
low-risk single-file plan or when 대협 declines review.

### 7. Ask once

If the request that started this design says to go on without asking and no finding needs 대협, report
the plan and review, then follow the approval row. A general permission to publish is not such a request.
Otherwise present in one message:

- the design and the plan, in the order of step 4, with the path of the saved plan
- the outcome of the review: its rounds, what it changed, and every `high` finding that is still open
  or was answered without another review
- the question: **승인**, **취소**, or what to change

| Reply | What you do |
| --- | --- |
| Approval | `"$pm" approve <KEY> <id>`, or `"$pm" approve --standalone --plan <plan>`. Then implement from step 1 of the plan. |
| `취소` / `cancel` | Close the plan as `dropped` and clean up as [retro](../retro/SKILL.md) says. |
| A change | Edit the plan and ask again. When that alters the approach, have the changed parts reviewed first, in a new count (step 6). |

Once active, proceed without asking after each step. Stop for a hold, a missing permission or a
decision outside the approved scope. Investigate surprises. Never relax approved criteria. Report
unmet ones, continue independent work and check the original criteria before `/retro`.

Before high-risk or multi-file work lands, have the diff reviewed as in step 6. Give the reviewer the
range, request, approved criteria and rules. Leave out how you made it and what you think of it. Ask
for public behavior nobody requested and for tests that were deleted or now accept a wrong result.
Review affected decisions again if the base changes them. Answer each finding with a fix or a run
that disproves it.
