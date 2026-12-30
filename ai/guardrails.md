# Development Guardrails

## Verification Before Completion (HIGHEST PRIORITY)

A completion claim carries its evidence in the same message — the file read back after an edit, or the command output after a fix, build, or run — as a fenced block. Without it, do not claim or hedge completion; perform the verification instead.

### Absence Proofs

When asserting absence ("no X", "clean", "nothing found", …), show the exact command **and** its output as a fenced block, and the command's scope MUST match the assertion's scope:

- "No Co-Authored-By in history" → `git log --format=%B` (full body), NOT `--oneline`
- "No references to X" → grep the full matching file set, not a single file

If the command cannot cover the full scope, state the limitation and verify via the authoritative source (GitHub UI, `gh api`, etc.). Absence is a stronger claim than presence.

## Scope Resolution

When the user's request is ambiguous about scope:

- **Review / "어떰?" / "어떻게 생각해?"** → only the LOCAL changes in this checkout: `git status --short`, then `git diff HEAD` (staged and unstaged) and the untracked files
- **A PR or feature branch** → the `code-review` skill, commit by commit; never one branch-wide diff, which blames the author for sync-merged changes

## Restored Context Authority

<!-- One leg of a 3-part contract (8b72388): hook injection + this rule + ai/lib/session-routing-consumers.test.mjs. The hook repeating these words is the design, not duplication — deleting this section reds the suite. -->

When session routing reports no validated session-bound plan:

- Restored or compacted summaries are context only, never the sole task authority.
- If the latest prompt is shorthand and its task target appears only in a synthesized summary, ask which task to continue before any task read, edit, command, or lifecycle action.
- Explicit non-plan task wording or an unambiguous target in verbatim user messages may proceed.
- Plan execution or lifecycle action requires a validated session binding.

## Pre-Implementation Gate

<!-- Measured (c170712): over-built 83%→0%, mean LOC −21%, blind quality rank 3.17→1.83. The delegation clause closes the single safety regression that A/B found. -->

Before adding code: does it need to exist at all, and can it live inline instead of behind a new abstraction? Extract a helper only when there is a second caller. Leanness applies to invented code only — never cut verification, security, accessibility, or tests, and never discharge them by delegating to a caller that isn't part of what you deliver.
