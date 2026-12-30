# Codex CLI Dotfiles — `~/.config/codex/`

Codex-only deploy logic and Codex-native files. Shared content lives in [`../ai/`](../ai/README.md).

## Structure

```
codex/
├── DEVGUARD.md                 # Codex-only instruction addendum appended to ~/.codex/AGENTS.md
├── config.toml.template        # Keys ENFORCED on every bootstrap (deep-merged into ~/.codex/config.toml)
├── hooks/                      # Codex hook commands
├── skills/                     # Codex-native skills (codex-* prefix)
│   └── codex-ask-claude/       # Codex-only skill; invokes as `ask-claude`
└── scripts/
    ├── bootstrap.sh            # Build AGENTS.md, deep-merge config.toml, overlay skills, prune bundled skills
    └── pre-commit-sensitive-scan.sh  # Read-only scan of the staged files for secrets
```

## Bootstrap behavior

Called from `ai/scripts/bootstrap.sh` (or directly).

1. **`~/.codex/AGENTS.md`** built from `ai/AGENTS.manifest`:
   - concat sources in manifest order; a source that is missing stops the build and leaves the deployed file as it was
   - append local `ai/memory/private/*.md` files not already in the manifest; private filenames stay out of tracked files and a missing directory is skipped
   - the leading frontmatter block of each file stripped; one that never closes stops the build
   - tokens sed-expanded for Codex (`{{TOOL_HOME}}` → `~/.codex`, `{{PLAN_DIR}}` → `.agents/plans`, etc.)
   - appends `codex/DEVGUARD.md` as the Codex-only addendum
   - `AUTO-GENERATED` header — direct edits are lost
   - written with mode 0600, like `config.toml`: it can hold private memory
   - the orchestrator then runs `ai/lib/verify-agents-md-size.sh`, which fails when the file is over this repository's budget. Codex itself does not cut this file

2. **`~/.codex/config.toml`** deep-merged with `config.toml.template`:
   - template keys override; the retired `experimental_network` table and legacy top-level hook arrays are removed; other user/machine keys (trust levels, NUX counters, MCP servers of your own, etc.) survive
   - `yq` (mikefarah) does the merge. Without it a first deploy copies the template and a later one stops with an error

3. **`~/.agents/skills/`** overlayed (note: not `~/.codex/skills/` — Codex discovery path is `~/.agents/skills/`):
   - per-skill symlinks from `ai/skills/*/`, `ai/skills/private/*/`, `codex/skills/*/`
   - unrelated user-added entries preserved; real entries sharing a managed skill name and all old `.stale.*` copies are archived under `~/.agents/skill-backups/`, outside skill discovery
   - plan/state/task artifacts are not deployed here; repo-local `.agents/plans`, `.agents/state`, and `.agents/tasks/` are sibling entries

4. **Bundled Codex system skills disabled by default**:
   - Codex installs them again when `~/.codex/skills/.system/.codex-system-skills.marker` is missing or stale, so bootstrap has the installed CLI refresh the marker, then removes the skill directories beside it
   - when the refresh fails it says so on stderr, keeps the directories and goes on deploying
   - user skills under `~/.agents/skills/`, `ai/skills/`, and `codex/skills/` are unaffected
   - set `CODEX_DISABLE_SYSTEM_SKILLS=0` before bootstrap to keep bundled skills

## What's enforced via template

`config.toml.template` is the list of the keys that always match the repo. What the values are for:

- `project_doc_max_bytes` limits a project's own AGENTS.md. The budget check for the global file borrows the number.
- `check_for_update_on_startup` is off: the package manager owns Codex updates.
- `approval_policy`, `approvals_reviewer` and `sandbox_mode` give maximum local autonomy: no approvals, no sandbox.
- `[desktop]` keeps the automatic import from Claude Code off, and leaves its hooks out should the import be turned on.
- `[features]` turns off the default apps and plugins and the install prompts for a skill's MCP dependencies.
- `[mcp_servers.pager]` and `[mcp_servers.gaebu]` are declared while their binaries are installed and removed when they are not.
- `[hooks]` holds the safety, final gate, message delivery and notification hooks.

Everything else under `~/.codex/config.toml` is user/machine-managed and is preserved across bootstraps.
Model and reasoning effort are local choices: the template never sets `model` or `model_reasoning_effort`, so bootstrap preserves the values selected on each machine.

The template also declares the opt-in `workspace-local-sockets` permission profile, extending `:workspace` with the notification socket and the current user's two tmux socket paths. Bootstrap expands the UID locally. Select it with `codex -c 'default_permissions="workspace-local-sockets"'`; an invocation override selects this profile over the legacy `sandbox_mode` in the user config (verified with Codex 0.163.0). The normal invocation keeps `danger-full-access`. Merely passing `--sandbox workspace-write` does not select the custom profile. On macOS with Codex 0.163.0 the profile does not yet grant the sockets: all three paths return EPERM because the allowlist never reaches Seatbelt (openai/codex#25416), while `codex sandbox -P workspace-local-sockets --allow-unix-socket <path>` does reach them. Windows validation only confirms configuration loading and policy selection.

## Status Line

Codex 0.167.0 provides a built-in `thread-name` footer item. The template puts it
first, followed by model, run state, task progress, context, quota, directory and
branch. `/statusline` opens the item picker.

At SessionStart and UserPromptSubmit, `hooks/pager-hook.sh` delivers pager messages, then
`hooks/pager-session-name.mjs` resolves the exact hook session's alias with
`pager whoami --session <id>`. It first connects through the running local
app-server's control socket. If that transport is unavailable, it starts a
short-lived `codex app-server --listen stdio://` client for the same persisted
thread. This covers desktop sessions without a CLI daemon, including after a
Windows reboot. Both paths read `thread/read` once and call `thread/name/set`
only when the name differs. Codex does not include the current thread name in
the hook input, so this read is needed to observe a rename made in the UI.
Codex dispatches SessionStart on the first turn; the name appears when that
hook runs. `/rename other` is restored to the pager alias on the next prompt.
An already matching name causes no write or adapter output. Other hook events
leave the thread name alone, and aliases are never changed from a thread name.

A consumed-poke `decision: block` remains byte-for-byte intact and skips the
adapter entirely. Pager 0.7.1 also preserves a wake whose SessionStart hook just
delivered the mail, so the first model turn can still run.

This adapter requires Node with the built-in WebSocket API (Node 22 or later),
jq, pager, and a local Codex CLI with the app-server APIs. Its optional update is
bounded to one second for alias lookup and three seconds total across server
transports. Missing aliases are ignored; connection failures produce a diagnostic
without blocking pager delivery. The fallback never starts a model turn or writes
Codex databases directly. Desktop windows may retain a cached title until they
read thread metadata again; switching away and back refreshes it. The fallback
does not send a live title event to an already open desktop window. Remote
threads unavailable in the local Codex home are not covered by this integration.
On Windows the npm-installed `codex` is a `codex.cmd` shim, which Node cannot
spawn directly, so `codex app-server proxy` is started through a shell there,
from the hook's own directory so that a `codex.cmd` in the session's repository
cannot run instead. The stdio fallback uses the same Windows shell boundary.
The loopback transport accepts only a request bearing a fresh random token and
closes after the one connection; it adds no package dependency.

After deploying the changed startup/prompt hooks, review their trust in `/hooks`.
For an existing session, select `thread-name` through `/statusline`, or restart
Codex to load the template's footer configuration. Local plan frontmatter is
still represented by the built-in `task-progress` signal rather than an external
status command.

Run the focused hook checks with:

```bash
node --test codex/hooks/pager-session-name.test.mjs
```

The protocol and wrapper fixtures also run on native Windows using Git Bash;
Windows no longer skips the behavioral suite. Tests replace executable lookup
inside child Node processes while exercising real socket and stdio transports.

## MCP servers

The template owns `pager` and `gaebu`, which run over stdio. When `~/.codex/config.toml` declares either one over HTTP, bootstrap stops with an error and leaves the file as it was: rename that server or remove its HTTP settings first. Every other `[mcp_servers.*]` block is managed by hand in `~/.codex/config.toml` and survives the merge.

`codex mcp list` shows what is registered, not whether a server starts. Codex does not expand `$HOME` in `command`, so give an absolute path or a name on PATH.

Keep MCP secrets out of plaintext `[mcp_servers.<name>.env]` tables.

## Skills

Codex discovers skills at `~/.agents/skills/` (note: `.agents/`, not `.codex/`). The bootstrap overlay merges three sources into that directory:

- `ai/skills/<name>/` — shared
- `ai/skills/private/<name>/` — shared but gitignored
- `codex/skills/codex-<id>/` — Codex-only (`ask-claude`)

Repo-local artifacts use `.agents/plans`, `.agents/state`, and `.agents/tasks/` (per-task backlog/closed/memory); do not place them under `.agents/skills`.

## Codex-only instructions

`codex/DEVGUARD.md` is appended to generated `~/.codex/AGENTS.md` after shared `ai/` content. Use it for Codex-specific invocation paths only; shared policy stays in `ai/`.

Before each `git commit` in 대협-owned repos, run `~/.config/codex/scripts/pre-commit-sensitive-scan.sh`. It checks staged paths and the complete staged text of each file, lines that were there before included. Only the ticket warning is limited to added lines and new paths. A Git read failure stops the scan. Surface any `FAIL` or `WARN` before committing.

The names `SHA-256`, `UTF-16` and `UTF-32` are excluded from ticket warnings
before the first match is selected. Actual ticket identifiers later in the same
text still warn. Run the index-based regression suite with
`node --test codex/scripts/pre-commit-sensitive-scan.test.mjs`.

## Hooks

Codex hook blocks are enforced through `config.toml.template`.
On Windows, every shell hook uses `command_windows` to pass stdin through `run-bash-hook.ps1` into Git Bash; direct `.sh` execution is not supported by PowerShell.

- `UserPromptSubmit` → `prompt-guard.sh` blocks high-confidence secrets before submission.
- `UserPromptSubmit` → `inject-context.sh` resolves the exact Codex session binding through `ensure-session` and injects the bound draft/active plan within a 30-second bound. An unbound main session gets no plan, since its `current.txt` is launcher-only, and every session without a validated binding gets the guard against continuing from a restored or compacted summary; direct `resolve-session` remains read-only.
- `SessionStart` and `UserPromptSubmit` → `pager-hook.sh` delivers mail from other sessions (see Status Line).
- `SessionStart`, `UserPromptSubmit` and `Stop` → `gaebu hook codex` injects the team position card and records prompt evidence.
- `PreToolUse` → `protect-files.sh` blocks sensitive file access (lockfiles are left to their package managers).
- `PreToolUse` → `publish-guard.sh` runs the publish check that Claude Code runs too (`ai/lib/publish-guard.sh`; see Hooks in `claude/README.md`). Approve a new hook once in `/hooks`, or Codex skips it.
- `PostToolUse` → `post-edit-pipeline.sh` auto-formats edited files within a time limit.
- `Stop` → `stop-gate.sh` runs the final gate and then sends task completion or review-needed notifications.
- `PermissionRequest` → `codex/hooks/notify.sh approval` sends approval notifications.

`config.toml` is the single hook source: bootstrap moves aside a `~/.codex/hooks.json` or `~/.codex/hooks/` that Codex imported from Claude Code.

The final gate formats and tests only the files the session changed with its edit tools. It is the same gate as Claude Code's, described under "Final gate" in `claude/README.md`, with the same budget, retries and suites (`ai/lib/repo-suites.sh`). `githooks/pre-commit` tests an agent's commit, which covers changes made through the shell.

Hook stdout follows the Codex 0.163.0 event schemas. PostToolUse returns one JSON
object with `hookSpecificOutput.hookEventName = "PostToolUse"` and
`hookSpecificOutput.additionalContext` containing the formatter feedback;
quiet runs emit nothing. Plain PostToolUse stdout is ignored by the model, and
bracket-prefixed text such as `[codex auto-format] ...` is mistaken for malformed
JSON. Stop formatting notices use the universal `systemMessage` field. Blocking
Stop failures retain stderr diagnostics and exit code 2 with bounded retries.
The version-pinned schemas and consumers are in
https://github.com/openai/codex/blob/rust-v0.163.0/codex-rs/hooks/src/schema.rs,
https://github.com/openai/codex/blob/rust-v0.163.0/codex-rs/hooks/src/events/post_tool_use.rs,
and https://github.com/openai/codex/blob/rust-v0.163.0/codex-rs/hooks/src/events/stop.rs.

Hook trust is machine-local. After a pull or bootstrap changes a hook definition
(including its matcher), open the Codex TUI on each machine and review the new or
changed hooks before trusting them. Bootstrap deploys the definitions; it does not
approve them. On Codex 0.163.0, headless `codex exec` can silently skip untrusted
hooks, so a successful command without hook activity does not verify the hooks.
To check without the TUI, compare each hook position with the
`[hooks.state."<config path>:<event>:<group>:<index>"]` tables in
`~/.codex/config.toml`: a position without a `trusted_hash` never runs, and
nothing says so. Use the TUI's hook review to grant trust yourself. The
`--dangerously-bypass-hook-trust` flag is only for controlled, explicitly authorized
integration tests; it does not replace that review or persist trust.

An already-running shared app-server can retain startup configuration warnings
from before bootstrap. If the current file is correct but the warning persists,
use `/daemon` in the TUI to restart the server, then check again. Restarting the
shared server can interrupt its connected sessions.

Notifications use the shared AgentNotifier socket and sender from `notifier/`. Codex hooks request focus-aware delivery (`AGENT_NOTIFIER_DELIVERY=focus-aware`): when the originating terminal is already frontmost the daemon suppresses the desktop alert and routes the message to the tmux pane instead — on both macOS and Linux. See [`notifier/README.md`](../notifier/README.md) for the protocol fields and Linux focus hooks (`AGENT_NOTIFIER_FOCUS_CHECK_CMD`).

Skill SKILL.md files use the same frontmatter as Claude (`name`, `description`, ...). Codex ignores unknown frontmatter keys (live-validated). Tool-specific directories keep the `codex-` prefix for ownership, while `name:` is the user-facing invocation/display name and may omit that prefix.

## Prerequisites

- `codex` (≥ 0.128.0) — `brew install codex` or via OpenAI Codex install instructions
- `yq` (mikefarah) — required for config.toml deep merge: `brew install yq`
- `go` — optional, for shared AgentNotifier sender/Linux daemon build
- Authentication via `codex login` (OpenAI Enterprise SSO supported)

## Sandbox

Codex skills that write to disk should declare the sandbox they need in their SKILL.md `Rules` section, as the shared `worktree` skill (`ai/skills/worktree`) does.
