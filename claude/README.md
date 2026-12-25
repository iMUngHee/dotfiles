# Claude Code Dotfiles — `~/.config/claude/`

Claude Code-only deploy logic and Claude-native files. Shared content lives in [`../ai/`](../ai/README.md).

## Structure

```
claude/
├── CLAUDE.md                   # Entry point — @imports PERSONAL/guardrails (from ai/) + DEVGUARD/MEMORY (claude-only)
├── DEVGUARD.md                 # Claude-only addendum (Skill Compliance, /design routing) — shared base in ai/guardrails.md
├── settings.json               # Claude Code settings (permissions, hooks, plugins)
├── rules/
│   └── claude-subagent-trust.md # Claude-only rule (subagent dispatch trust)
├── memory/
│   └── claude-feedback_*.md    # Claude-only feedback memories (claude- prefix)
├── skills/
│   └── claude-ask-codex/       # Claude-only skill; invokes as `ask-codex`
├── hooks/                      # PreToolUse, PostToolUse, UserPromptSubmit, Stop, etc. — see Hooks section
│   └── lib/                    # Shared helpers
├── agents/                     # Subagent definitions (pre-commit-verifier, reviewer, verifier)
├── mods/                       # Function-hook mods (pm-band, pager-view, gaebu) — see Mods section
├── workflows/                   # Reusable dynamic-workflow scripts — see Measuring a rule
├── commands/                   # Slash command definitions
├── keybindings.json            # Overrides of default keybindings only (tmux-safe ctrl+x chords)
├── extensions/
│   └── statusline.sh           # Status line (model, context, cost, quota/proxy status)
└── scripts/
    ├── bootstrap.sh            # Deploy ai/ + claude/ → ~/.claude/
    └── sync-back.sh            # Pull repo-tracked keys back from ~/.claude/settings.json
```

## Prerequisites

- `jq` — required by bootstrap, statusline
- `go` — optional, for shared AgentNotifier sender build (required for the Linux daemon)
- `swiftc` — optional on macOS, for shared AgentNotifier build (Xcode CLI tools)
- `notify-send` (libnotify) — Linux only, for desktop notifications

## Setup

```bash
git clone <repo> ~/.config
~/.config/ai/scripts/bootstrap.sh           # orchestrator: deploys ai/ + claude/ + codex/
# or claude-only:
~/.config/claude/scripts/bootstrap.sh
```

Bootstrap will:

1. Symlink `ai/PERSONAL.md`, `ai/guardrails.md` and `claude/{CLAUDE,DEVGUARD}.md` into `~/.claude/`
2. Symlink `hooks/`, `commands/`, `agents/`, `mods/` (wholesale dir symlinks, Claude-only) into `~/.claude/`
3. Per-file symlinks for `rules/` (merged ai/ + claude/) and `memory/` (merged ai/ + claude/ + ai/private)
4. Auto-generate `~/.claude/MEMORY.md` (Shared / Claude-only / Private sections, with `AUTO-GENERATED` header)
5. Per-skill symlinks in `~/.claude/skills/` from `ai/skills/`, `ai/skills/private/`, `claude/skills/`. Real entries sharing a managed skill name and old `.stale.*` copies are preserved under `~/.claude/skill-backups/`, outside skill discovery.
6. Copy executable scripts to `~/.claude/scripts/` (excluding bootstrap/sync-back)
7. Merge `settings.json` (repo keys override; local-only keys like `model` preserved; permissions resolved against `~/.claude/.settings-repo-managed.json`, so an entry the repo dropped is removed while one you approved at a prompt stays)

The top-level orchestrator (`ai/scripts/bootstrap.sh`) builds the shared AgentNotifier from `notifier/` after Claude/Codex deploy.

## Sync

Git hooks (`.git/hooks/`) handle sync:

- **`pre-commit`** — runs `ai/scripts/sync-back.sh`, stages changed `claude/settings.json`
- **`post-merge`** — runs `ai/scripts/bootstrap.sh` if any of `ai/`, `claude/`, `codex/` changed, then `ai/scripts/vendor.sh check` and a sync of its `update` / `missing` rows
- **`post-rewrite`** — runs `post-merge` after a rebase, since `pull.rebase` pulls over local commits never reach it

sync-back copies the repo-tracked permission entries and env keys back from `~/.claude/settings.json`. An entry the repo added but has not deployed yet is kept; an entry that was deployed and then removed from the deployed file (for example in the Claude Code UI) is dropped from the repo. The deploy record `~/.claude/.settings-repo-managed.json`, which bootstrap writes, tells the two apart, so a new permission or env key can be committed before it is deployed.

### Manual sync

```bash
ai/scripts/sync-back.sh [--strict]   # local → repo (settings.json + manifest drift check)
ai/scripts/bootstrap.sh              # repo → local (re-deploy)
```

## What's synced vs local-only

| Synced (git) | Local-only |
|---|---|
| `claude/CLAUDE.md`, `DEVGUARD.md`, `settings.json` | `model` in settings.json |
| Hooks, commands, rules, agents, extensions | `policy-limits.json`, `tool-failures.log` |
| Public skills + memory files | `ai/skills/private/` (work-only), `ai/memory/private/` (work-only) |
| `claude/scripts/`, `ai/scripts/`, `codex/scripts/` | `~/.claude/MEMORY.md` (regenerated) |

## Generated files (do not edit)

- `~/.claude/MEMORY.md` — built from `ai/memory/`, `claude/memory/`, `ai/memory/private/` walks
- `~/.codex/AGENTS.md` — built from `ai/AGENTS.manifest`, then local `ai/memory/private/*.md`

Direct edits are lost on the next bootstrap. Edit source files in `ai/` or `claude/` (or `codex/` for Codex-only) and re-run bootstrap.

## Hooks

All hooks use session-isolated temp files (`/tmp/claude/sessions/${SESSION_ID}/`).

| Hook | Event | Purpose |
|------|-------|---------|
| `protect-files.sh` | PreToolUse (Bash, Edit, Write, MultiEdit) | Block edits/commands targeting sensitive files (.env, keys; not lockfiles); block writes to generated files (`AUTO-GENERATED`/`@generated`/`DO NOT EDIT` header) |
| `prompt-guard.sh` | UserPromptSubmit | Block prompts containing accidentally pasted secrets, and any prompt it cannot read or check in time. A blocked prompt can still remain in the local transcript and prompt history |
| `inject-context.sh` | UserPromptSubmit | Resolve the exact Claude session binding, allow only checkout-local legacy normalization, and inject bound plan/worktree routing (30s bound); unbound main is plan-free, `current.txt` is launcher-only, and the shared restored/compacted-summary continuation guard is delivered. A conversation reopened from the agents view continues under a new session id; when the old transcript's last row is `continued-in` naming this session, the binding it held (draft/active only) is carried over and shown as `inherited from <id>`. `/clear`, `/branch` and `--resume` write no such row. Codex has no equivalent, so its adapter does not do this |
| `notify.sh` | Notification, PermissionRequest | AgentNotifier desktop/tmux notification on approval requests |
| `stop-handler.sh` | Stop | Final gate — auto-format the files this session edited, then this repo's own test suites selected by changed path. No type checker, for any language |
| `post-edit-pipeline.sh` | PostToolUse (Edit, Write, MultiEdit) | Auto-format (30s debounce) and record the edited file for the Stop gate. No type checker |
| `compact-restore.sh` | SessionStart (matcher: compact) | Inject git branch, recent commits, modified files |
| `log-tool-failure.sh` | PostToolUse | Log tool failures to `~/.claude/tool-failures.log` |
| `log-instructions.sh` | InstructionsLoaded | Log loaded instruction files for debugging |

### Gate stages (stop-handler.sh / codex stop-gate.sh)

Both gates run the same stages, and both are scoped to `$HOME/.config` so other projects are untouched. Triggers are per-path, so an untouched area costs nothing:

Staged, unstaged, and untracked files select suites; only tracked changes the session made through its edit tools since its last Stop may be auto-formatted, so other sessions' edits stay as they are. The post-edit hooks record them in `/tmp/{claude,codex}-edited-files-<session>`. Repository matching uses directory identity so Windows Git and Git Bash path spellings agree. Selected suites share 300 seconds in total, within the 360-second hook registration (both tools specify seconds). No type checker runs for any language: checking belongs to each project and to the language skills.

In `$HOME/.config`, both gates skip the suites when the tree state already passed, so another session's unchanged uncommitted edits do not re-run the same suites on every Stop. The key covers what selected the suites (the path list and which runners are on PATH), HEAD, the unstaged and staged diffs apart, and the content of every untracked file that is not ignored. It is stored at `git rev-parse --git-path {claude,codex}-final-gate-pass`. A run records its key only when every selected suite passed and the tree still matches after them, so an edit made while the suites run is checked on the next Stop; a failing or retry-exhausted run records nothing. Gitignored inputs such as `node_modules` and runner versions are not keyed: after an `npm install` or a toolchain upgrade that leaves the tree unchanged, delete the pass file to force a run.

| Changed path | Suite | Approx |
|---|---|---|
| `{ai,claude,codex}/**/*.{md,sh}` | contract tests (`session-routing-consumers`, `inject-context-hooks`) | 15s |
| `ai/lib/**` | every `ai/lib/*.test.mjs` | 50s |
| `ai/skills/pm-roadmap/**` | `npm test` (tsx) | 50s |
| `ai/skills/pm-context/**` | `npm test` (tsx) | 1s |
| `ai/skills/config-audit/**`, `claude/mods/**`, `{ai,claude,codex}/**/*.md` | `go test -count=1 ./...` (includes the strict YAML parse of every tier frontmatter and the skill names mods leave free) | 2s |
| `claude/mods/**` | `claude plugin test` per mod | 1s |
| `nvim/**` | `inline_review_spec.lua` (headless) | 20s |

Instruction files are asserted by exact string match in `ai/lib/*.test.mjs`, and no type checker runs at all — so without the first stage a rule can be edited out while its suite goes red unnoticed. That happened once (`1851931`).

The last two stages were added after the same gap opened twice more: mods and the Lua are `.ts`/`.tsx`/`.lua`, which the instruction trigger's `\.(md|sh)$` does not match and no type checker reaches, so five consecutive commits to `graph.tsx` and four to `inline_review/` ran no suite at all — `nvim/README.md` documented its command and nothing called it.

## Mods

Mods are Claude Code plugins built on function hooks (2.1.287+, early access: the
API moves between releases). Each folder under `mods/` is one plugin; bootstrap
links `~/.claude/mods` to this directory, and `settings.json`
`env.CLAUDE_CODE_PLUGIN_DIRS` loads them in every session, the desktop app's
Code tab included. Their panes browse the pm, pager and gaebu CLIs; mutations
remain in those engines. Gaebu's event hooks also record session heartbeats and
composer evidence.

| Mod | Draws | Reads |
|-----|-------|-------|
| `gaebu` | Native operations desk: attention queue, selected inspector, nested units and full duty contracts. `o/g/d` switch views, `j/k` navigate, `f` filters attention, `r` refreshes and `h` opens help. Narrow panes stack; wide panes split. | `gaebu me`, `gaebu board`, `gaebu duty show` |
| `pm-band` | One band line above the prompt — the bound plan's id, a meter with a segment per step (`▰` done, a hollow `▱` for the current one) and the current step (`○ no plan` when unbound), with `steps` and `graph` controls pinned right that open `/pm` on that tab. `/pm` opens a pane under a tab strip: steps (status chip, gauge, a `NOW` card with the current step in full, then every step), backlog (a section per task, priority chips, `⤷ needs X` / `⤷ after X` before the title), and a force-directed dependency graph on a pannable canvas (drag a node, click or arrows to pick, drag empty space or shift+arrows to pan, `+`/`-` zoom, `0` fit; the desktop places each run of the drawing at its cell; VS Code and mobile get the backlog list). | `ai/lib/worktree.mjs resolve-session`, the plan file, `pm-roadmap.ts list --json --all` (pane open only) |
| `pager-view` | `✉ <name>`, a `N new` chip and the last message under the pm line, the live count pinned right — mail since this session last opened `/pager`. `/pager` opens the chats: a two-line row per peer this session has talked with (newest first, with its unread count); peers without messages are not listed. `j`/`k` and `o` (or a click on a name) open a room drawn as a transcript — the peer's runs under a `● name  HH:MM` line, this session's beside a `▎` bar, bodies in Markdown, a `new` rule above the first unread message, where the room opens; the newest and unread messages are whole and older ones fold past 8 lines (`e` unfolds them all); `b` in the bottom bar goes back. | `pager whoami`, `pager ls --session` (ID column only), `pager export`, `pager who` |

- **What they show and how** is `mods/design-contract.md` (experience and the
  Console interface system: a tab strip, chips, one focal card per view, pager
  rooms as a transcript, a key bar; one accent per meaning).
- **Band order** is the `CLAUDE_CODE_PLUGIN_DIRS` order: the first entry is the
  outer hook and draws on top, so pm-band comes first.
- **I/O never runs while drawing.** Events and timers refresh `$.state`;
  `ui.render` only reads it. A refresh is single-flight and tagged with the
  session id, so a `/clear` or `/resume` never shows the previous session's data.
- **The pager badge's baseline** is in `$.store` per session id: a reload keeps
  it, a new session starts its own, and mail from before the first look is not
  new. It is the badge's own notion of "seen"; pager's delivery state is untouched.
  Each room's last-read mark sits beside it (`seen:<session>`): opening a room
  clears that room's count, while the band badge still clears on `/pager`.
  Old ones are never pruned — one entry per session, forever, against `$.store`'s
  4 MiB cap, which is tens of thousands of sessions away.
- **`pager export` has no filter**, so the pane reads the whole database on every
  refresh and tops out near 2,200 messages, where `$.process.run` truncates and
  the band sticks on its last good line with a dim `?`. The pane names the reason.
- **The step grammar** is pm's: `ai/skills/pm-roadmap/ops.ts` `planStep`. Change
  both together.
- **The graph** draws at most 120 nodes (the current plan's task when one is
  bound, every task otherwise) and keeps its Client props under 60,000 characters.
  It needs a `Client` surface (terminal, desktop); elsewhere the tab shows the list.

Develop in a worktree, never in main: a `CLAUDE_CODE_PLUGIN_DIRS` folder is
watched, so saving into main reloads every live session at once.

```bash
claude plugin validate claude/mods/pm-band      # what the engine would refuse
claude plugin test claude/mods/pm-band          # *.test.ts against the engine
tsc -p claude/mods/pm-band                      # after one load lays .claude-plugin/types/
claude --plugin-dir claude/mods/pm-band --plugin-dir claude/mods/pager-view --plugin-dir claude/mods/gaebu
```

`.claude-plugin/types/` is written by the engine on every load and is git-ignored.
The Stop gate runs `claude plugin test` for every mod on a `claude/mods/**`
change, but does not type-check them (no hook runs a type checker), so run
`tsc -p <mod folder>` yourself.

## Measuring a rule

`workflows/rule-ab.js` A/B-tests one instruction against real tickets: each ticket runs with and without the rule text, n times per arm, and a blind judge that never sees which arm produced what scores size, requirement fit, safety, and over-building.

```
Workflow({ scriptPath: "~/.config/claude/workflows/rule-ab.js", args: {
  rule: "<the exact instruction text under test>",
  tickets: [{ key: "colorpick", brief: "<request as a user would phrase it>" }],
  runs: 2
}})
```

Pick tickets that contain a genuine over-build trap (a native feature already covers the need) and whose deliverable is code the agent can write from the brief alone. It found the Pre-Implementation Gate's delegation loophole (`c170712`).

**It does not fit every question.** An instruction that depends on repo state, git, or worktrees cannot be isolated this way — attempting it on `design/SKILL.md` module splitting produced 0% completion on both arms and no signal.

Claude Code's built-in notification emitter is disabled via `preferredNotifChannel: notifications_disabled` in `settings.json`, so desktop alerts go through a single path (`notify.sh` → AgentNotifier) instead of the terminal's own emitter — which otherwise surfaced under the terminal app's name (e.g. Ghostty), especially while waiting on approvals.
