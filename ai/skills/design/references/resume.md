# Resuming a plan in progress

Both modes find the plan through the session-routing block of the current prompt:

```bash
PM_SESSION_TOOL="<injected session tool>" PM_SESSION_ID="<exact injected session id>" node "$HOME/.config/ai/lib/worktree.mjs" resolve-session --root "$(git rev-parse --show-toplevel)" --tool "<injected session tool>"
```

`pm` is `$HOME/.config/ai/skills/pm-roadmap/pm`; set it in every command that uses it.

## Handoff mode (`/design handoff`)

Package the current session-bound plan so a fresh session or another agent can resume it with full context. **Writes nothing** — the canonical plan and its execution mapping remain the durable source of truth. The binding of this session is not handed over: a session started in the execution root takes the plan selected in that worktree. This is the mid-execution counterpart to `pm next` (which kicks off a *backlog item* before implementation); handoff kicks off an *in-flight plan* mid-implementation, and Continue mode is its consumer.

1. Run the read-only `resolve-session` above. Unbound,
   missing, or terminal → report no in-flight plan and stop. A routing error is reported
   verbatim. Use the returned `execution_root` for all subsequent reads.
2. Branch on the plan's frontmatter `status`:
   - **`done` / `dropped`** (stale pointer) → report "not an in-flight plan (already terminal)" and stop; do not hand off.
   - **`draft`** (unapproved) → hand off, but put "⚠ this plan is still `draft` (unapproved) — `/design continue` follows steps 6 and 7 before implementing" at the top of the prompt.
   - **`active`** → normal handoff.
   - **any other / unknown status** → report "invalid plan status" and stop (the lifecycle only creates draft/active/done/dropped; this is a guard).
3. Extract from the plan: `id` / `title` / `status`, Goal, Verifiable Success Criteria, Risks, and the `## Implementation Steps` split into **done (`- [x]`)** and **remaining (`- [ ]`)**. If zero steps remain, put "all steps complete — check the success criteria then run `/retro` in the fresh session" in the prompt instead of a resume pointer.
4. For a pm-loop plan (`pm_loop: true`), pull the owning task's memory via `"$pm" get <id>` (id == plan slug). **On `"$pm" get` failure / item-not-found (linkage drift)** → note that fact and continue with a plan-only handoff (do not stop). Skip this step for a standalone (`pm_loop: false`) plan.
5. Emit a paste-ready kickoff prompt containing the mapping and rooted resume commands:
   `codex -C <execution_root>` and `cd <execution_root> && claude`, plus `/design continue`.
6. Copy the prompt to the clipboard (`pbcopy`; `wl-copy`/`xclip` on Linux; `clip.exe` on Windows), then tell the user to paste it into the fresh session and stop. **If clipboard access fails, do NOT claim it was copied** — print the prompt inline (fenced) and tell the user to copy it manually.

## Continue mode (`/design continue`)

Resume the in-flight plan in THIS session.

1. Run the `resolve-session` above; re-anchor the session to its
   `execution_root`. Unbound/missing or a routing error stops with the exact remediation.
   Never consult main launcher state or continue from main.
2. Branch on frontmatter `status`: `draft` → unapproved, so go on with `SKILL.md`: step 6 unless `## Plan Review Loop` records a finished review or a valid `SKIP` for this approach, then step 7 / `done` · `dropped` (stale pointer) → report and stop / any other · unknown → report "invalid plan status" and stop.
3. `active`:
   - **Unchecked `- [ ]` steps remain** → summarize the done steps, locate the first unchecked step, and resume implementation from there (honor the Rules of `SKILL.md`: check each step off with `"$pm" plan-step check` as it lands; implement only against the active plan).
   - **No unchecked steps remain** (all `- [x]`) → implementation is complete. Do NOT create new work or re-run steps. Check the success criteria before `/retro` to close it, and stop (the `done` transition is /retro-exclusive per the Rules of `SKILL.md`).
