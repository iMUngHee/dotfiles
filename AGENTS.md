# dotfiles

Shell, editor, desktop and AI assistant settings for Linux (Omarchy), macOS and Windows. The
repository is public. `ai/README.md` explains the assistant part, `PLATFORMS.md` the checks for each
system.

## Goals

1. **대협 can use the first result as it is.** When this conflicts with finishing sooner or asking less,
   this wins.
2. **대협's turn comes back only for what 대협 alone can decide or do.** Reach 0 questions about
   something already allowed.
3. **Nothing private or unapproved leaves the machine.** Reach 0 cases.
4. **The harness never keeps 대협 waiting.** Its own hooks stay under 100 ms; a turn that changed no
   file ends without a test run.
5. **The same request gives the same result** in Claude Code and Codex, on all three systems.

## Principles

When options both work, choose by these and name the line that decided. When 대협 overturns a choice,
change the line in the same work.

- **Delete over keep.** Unused, replaced or finished things go, backups and leftovers included; git
  brings them back. What 대협 chose and brought in stays until 대협 drops it, used or not.
- **Redesign over patch** when the premise is old. The size of the change is no objection.
- **The smallest mechanism over the complete one** in agent machinery: a line before a skill, a skill
  before a hook, a hook before a program. Drop what costs more upkeep than the mistake it prevents.
  What people see and use aims at the best of its kind instead.
- **What others have proved over our own experiments.** Look outside first. Between candidates, ours
  included, compare once on the same task. Take advice only where it changes a result here.
- **One form for every tool, language and system** over the best one for each.
- **Do it yourself over handing 대협 steps:** clicks, downloads, sign-in pages, long pastes. Leave
  only what needs 대협's hands or password.
- Finish what belongs to the work in the same run; "noted for later" is no end state for it. Unrelated
  finds go to the backlog. What 대협 put off stays out until 대협 brings it back.
- Tools taken from outside follow their latest release, checked at every pull.
- A request to pull here means the whole round: pull, deploy, run the checks, fix what they find,
  commit and push. When 대협 says to wait, stop after the pull, which deploys on its own.
- After a defect, say which check should have caught it, and add that one.
- What belongs to one machine stays untracked, in the `private` files.

Never:

- Commit a secret. [check: githooks/pre-commit]
- Publish beyond the standing permission. [check: ai/lib/publish-guard.sh]
- Let an agent commit when a suite failed or could not run. [check: githooks/pre-commit]
- Let the text that every session reads grow past its limit. [check: ai/tests/always-read.test.mjs]
- Edit a deployed copy instead of its source. [unchecked: pre-commit prints the settings that differ,
  the author reads it]
- Write 대협's words or private project names into this public repository. [unchecked: the
  pre-commit-verifier agent, in Codex the author, reads the added lines and the message for them]
