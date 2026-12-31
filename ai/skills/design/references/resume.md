# Resuming a plan in progress

`handoff` packs up the plan this session is bound to, so that a fresh session or another agent can go
on with it. `continue` picks such a plan up in this session. Both find it through the session-routing
block of the current prompt:

```bash
PM_SESSION_TOOL="<injected session tool>" PM_SESSION_ID="<exact injected session id>" node "$HOME/.config/ai/lib/worktree.mjs" resolve-session --root "$(git rev-parse --show-toplevel)" --tool "<injected session tool>"
```

When the output names an error or a remedy, report both verbatim and stop, also when it says that the
session is unbound. Otherwise, unbound or without a plan, report that no plan is in progress and stop.
Never look for a plan in main's launcher state and never continue from main. Read everything below
from the returned `execution_root`.

`pm` is `$HOME/.config/ai/skills/backlog/pm`; set it in every command that uses it.

| `status` of the plan | Handoff | Continue |
| --- | --- | --- |
| `draft` | Hand it off with "⚠ this plan is still `draft` (unapproved) — `/design continue` follows steps 6 and 7 before implementing" at the top of the prompt | Not approved: go on with `SKILL.md` at step 6, or at step 7 when `## Plan Review Loop` records a finished review or a valid `SKIP` for this approach |
| `active` | Hand it off | Go on implementing |
| `done`, `dropped` | Report "not an in-flight plan (already terminal)" and stop | The same |
| anything else | Report "invalid plan status" and stop | The same |

## Handoff (`/design handoff`)

This writes nothing: the plan and its execution mapping stay the source of truth. The binding is not
handed over. A session started in the execution root takes the plan selected in that worktree.

1. Take from the plan its `id`, `title`, `status`, Goal, Verifiable Success Criteria and Risks, and
   the Implementation Steps split into done (`- [x]`) and remaining (`- [ ]`). When none remain, put
   "all steps complete — check the success criteria then run `/retro` in the fresh session" where the
   next step would stand.
2. For a `pm_loop: true` plan add the task's memory from `"$pm" get <id>`, whose id is the plan's.
   When that fails or finds no item, note it and go on with the plan alone.
3. Write a prompt that is ready to paste, with all of this, the execution mapping, the two ways to
   start there (`codex -C <execution_root>` and `cd <execution_root> && claude`) and
   `/design continue`.
4. Copy it to the clipboard (`pbcopy`; `wl-copy` or `xclip` on Linux; `clip.exe` on Windows), tell
   the user to paste it into the fresh session, and stop. When copying fails, do not say that it was
   copied. Print the prompt in a fenced block and ask the user to copy it.

## Continue (`/design continue`)

Work in the plan's `execution_root` from here on.

- **Unchecked steps remain**: summarize the done ones and resume at the first unchecked step, under
  the Rules of `SKILL.md`.
- **None remain**: the implementation is complete. Do not create work or run steps again. Check the
  success criteria, point to `/retro`, which alone closes the plan, and stop.
