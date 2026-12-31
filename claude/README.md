# Claude Code Dotfiles — `~/.config/claude/`

Claude Code-only deploy logic and Claude-native files. Shared content lives in [`../ai/`](../ai/README.md).

## Structure

```
claude/
├── CLAUDE.md                   # Imports the shared PERSONAL.md and guardrails.md
├── settings.json               # Claude Code settings (permissions, hooks, env, status line)
├── rules/
│   └── claude-subagent-trust.md # Claude pre-commit instructions
├── memory/
│   └── claude-feedback_*.md    # Claude-only feedback memories (claude- prefix)
├── skills/
│   └── claude-ask-codex/       # Claude-only skill; invokes as `ask-codex`
├── hooks/                      # PreToolUse, PostToolUse, UserPromptSubmit, Stop, etc. — see Hooks section
│   └── lib/                    # Shared helpers
├── agents/                     # Subagent definitions (pre-commit-verifier, reviewer, verifier)
├── mods/                       # Function-hook mods (pm-band, pager-view, gaebu) — see Mods section
├── keybindings.json            # Overrides of default keybindings only (tmux-safe ctrl+x chords)
├── extensions/
│   └── statusline.sh           # Status line (model, context, cost, and rate limits from stdin)
└── scripts/
    ├── bootstrap.sh            # Deploy ai/ + claude/ → ~/.claude/
    └── sync-back.sh            # Copy repo-tracked keys back from ~/.claude/settings.json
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

Run it from the main checkout: it points `~/.claude` and the repository's hooks at the checkout it runs from, and the orchestrator refuses a linked worktree.

Bootstrap will:

1. Symlink `ai/PERSONAL.md` and `ai/guardrails.md` into `~/.claude/`, and copy `claude/CLAUDE.md` there so that its imports resolve beside them. Re-run bootstrap after editing it.
2. Symlink `hooks/`, `agents/`, `mods/` (wholesale dir symlinks, Claude-only), `keybindings.json` and the status line into `~/.claude/`
3. Per-file symlinks for `rules/` (merged ai/ + claude/) and `memory/` (merged ai/ + claude/ + ai/private)
4. Auto-generate `~/.claude/MEMORY.md` (Shared / Claude-only / Private sections, with `AUTO-GENERATED` header)
5. Per-skill symlinks in `~/.claude/skills/` from `ai/skills/`, `ai/skills/private/`, `claude/skills/`. Real entries sharing a managed skill name and old `.stale.*` copies are preserved under `~/.claude/skill-backups/`, outside skill discovery.
6. Merge `settings.json` (see below)
7. Register the pager and gaebu MCP servers when their binaries are installed

The top-level orchestrator (`ai/scripts/bootstrap.sh`) builds the shared AgentNotifier from `notifier/` after Claude/Codex deploy.

### How settings.json merges

Repo keys override the deployed ones, and what you added on this machine stays: a key such as `model`, a permission approved at a prompt, a hook of your own. Bootstrap records what the repo contributed in `~/.claude/.settings-repo-managed.json`. The next deploy removes what the repo has dropped since, unless you changed its value.

Do not set `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` in `env`: it forces every session to the `default` permission mode, over `permissions.defaultMode` and `--permission-mode` (measured on Claude Code 2.1.358). The `permissions.deny` rules protect credential paths without it.

`syncClaudeAiSkills: false` keeps the skills of the claude.ai account out of terminal sessions. The copies uploaded for Cowork (`windows/scripts/pack-skills.ps1`) would otherwise be listed as `anthropic-skills:<name>` next to the deployed skills, without the edits made since. Anthropic's own account skills (`pdf`, `xlsx`, `docx`, `pptx` and others) go with them.

`preferredNotifChannel: notifications_disabled` turns Claude Code's own notifications off, so desktop alerts take one path (`notify.sh` → AgentNotifier). The terminal's emitter would show them a second time under the terminal app's name.

## Sync

Bootstrap points `core.hooksPath` at `githooks/`:

- **`pre-commit`** — names the top-level keys in which `~/.claude/settings.json` differs from the repo, without changing the commit. When an agent commits (`CLAUDECODE` or `CODEX_THREAD_ID` is set), it runs the connected suites on the staged content and refuses the commit when one fails. A person's commit is not tested, and a worktree whose branch predates `ai/lib/repo-suites.sh` is left alone.
- **`post-merge`** — in the main checkout, runs `ai/scripts/bootstrap.sh` if any of `ai/`, `claude/`, `codex/` changed, then `ai/scripts/vendor.sh check` and a sync of its `update` / `missing` rows. It prints whether each of the two worked, and names the entries whose upstream did not answer. A linked worktree deploys nothing.
- **`post-rewrite`** — runs `post-merge` after a rebase, since `pull.rebase` pulls over local commits never reach it

### Manual sync

```bash
ai/scripts/sync-back.sh --check      # name the keys that differ; write nothing
ai/scripts/sync-back.sh [--strict]   # local → repo (settings.json + manifest drift check)
ai/scripts/bootstrap.sh              # repo → local (re-deploy)
```

sync-back copies the values of the keys the repo tracks from `~/.claude/settings.json` into `claude/settings.json`; review the diff and commit it. An entry the repo added but has not deployed yet is kept. One that was deployed and then removed from the deployed file (for example in the Claude Code UI) is dropped from the repo. The deploy record tells the two apart.

## What's synced vs local-only

| Synced (git) | Local-only |
|---|---|
| `claude/CLAUDE.md`, `settings.json` | `model` in settings.json |
| Hooks, rules, agents, mods, extensions | `policy-limits.json` |
| Public skills + memory files | `ai/skills/private/` (work-only), `ai/memory/private/` (work-only) |
| `claude/scripts/`, `ai/scripts/`, `codex/scripts/` | `~/.claude/MEMORY.md` (regenerated) |

## Generated files (do not edit)

- `~/.claude/MEMORY.md` — built from `ai/memory/`, `claude/memory/`, `ai/memory/private/` walks
- `~/.codex/AGENTS.md` — built from `ai/AGENTS.manifest`, then `codex/DEVGUARD.md`

Direct edits are lost on the next bootstrap. Edit source files in `ai/` or `claude/` (or `codex/` for Codex-only) and re-run bootstrap.

## Hooks

| Hook | Event | Purpose |
|------|-------|---------|
| `protect-files.sh` | PreToolUse (Bash, Edit, Write) | Block edits/commands targeting sensitive files (.env, keys; not lockfiles); block writes to generated files (a header line that starts with `AUTO-GENERATED` or `@generated`, or reads `Code generated by … DO NOT EDIT`) |
| `~/.config/ai/lib/publish-guard.sh` | PreToolUse (Bash) | Block a push, release, issue, pull request or package that goes to a repository 대협 does not own, or that cannot be undone, until 대협 answers. The refusal prints a `meolli approve` line that sends 대협 a card on Discord: a press on it within a week lets this very command through once, in this folder and for the session that asked, and a no takes back what was typed before. There is no card for a script, a variable, `$( )`, a push without its branch or work on a pull request without its number, because the card would not show what runs. Text typed on Discord counts only for someone else's repository. `ai/lib/publish-rules.txt` holds the owner, the branches that may be force-pushed and the repositories on hold. It is a net for honest mistakes: a program or a nested script that publishes on its own is not seen |
| `prompt-guard.sh` | UserPromptSubmit | Block prompts containing accidentally pasted secrets, and any prompt it cannot read or check in time. A blocked prompt can still remain in the local transcript and prompt history |
| `inject-context.sh` | UserPromptSubmit | Resolve the exact Claude session binding and inject the bound plan and worktree routing (30s bound). An unbound main session gets no plan, since its `current.txt` is launcher-only, and every session without a validated binding gets the guard against continuing from a restored or compacted summary. A conversation reopened from the agents view continues under a new session id; when the old transcript's last row is `continued-in` naming this session, the binding it held (draft/active only) is carried over and shown as `inherited from <id>`. `/clear`, `/branch` and `--resume` write no such row. Codex has no equivalent, so its adapter does not do this |
| `notify.sh` | Notification, PermissionRequest | AgentNotifier desktop/tmux notification on approval requests |
| `post-edit-pipeline.sh` | PostToolUse (Edit, Write) | Auto-format (30s debounce) and record the edited file for the Stop gate |
| `stop-handler.sh` | Stop | Final gate — see below |
| `pager hook` | SessionStart, UserPromptSubmit, Stop | Deliver mail from other sessions, when pager is installed |
| `gaebu hook claude` | SessionStart, UserPromptSubmit, Stop | Inject the team position card and record prompt evidence, when gaebu is installed |

No hook runs a type checker, for any language: checking belongs to each project and its CI.

### Final gate (stop-handler.sh / codex stop-gate.sh)

Both tools run the same gate over the files the session changed with its edit tools:

1. Format the tracked ones. The post-edit hook records them in `/tmp/{claude,codex}-edited-files-<session>`, so other sessions' edits stay as they are.
2. Run the suites `ai/lib/repo-suites.sh` connects to them. It applies to this repository only, in the checkout the file belongs to, linked worktrees included.
3. When a suite fails, block the stop so the agent can fix it, twice. The third time the session stops and the message says which suites still fail. The files stay on the session's unchecked list, so the next Stop tests them again.

Formatting and suites share 300 seconds, within the 360-second hook registration. A suite whose runner or `node_modules` is missing is reported as `SKIPPED` with the reason. It does not block a stop, but `pre-commit` refuses an agent's commit that has one.

A change made through Bash reaches no edit hook. `pre-commit` tests that one, from the staged content in a temporary checkout, so neither unstaged edits nor another session's files take part. Git runs no `pre-commit` for a clean merge or cherry-pick, or for a rebase; one finished by hand after a conflict does run it, except in a rebase.

`ai/lib/repo-suites.sh` holds the connections: a test runs when it changes itself, when a file of its skill or mod changes, or when the table in that file names it. `ai/lib/tests/repo-suites.test.mjs` fails when a script selects no suite or a test reads a file that does not select it, so a new script needs either a test or a stated reason there.

```bash
echo claude/settings.json | ai/lib/repo-suites.sh list   # which suites a path selects
git diff --name-only | ai/lib/repo-suites.sh run         # run them here
```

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
| `pm-band` | One band line above the prompt — the bound plan's id, a meter with a segment per step (`▰` done, a hollow `▱` for the current one; up to 20 steps, the count alone past that) and the current step (`○ no plan` when unbound), with `steps` and `graph` controls pinned right that open `/pm` on that tab. `/pm` opens a pane under a tab strip: steps (status chip, gauge, a `NOW` card with the current step in full, then every step), backlog (a section per task, priority chips, `⤷ needs X` / `⤷ after X` before the title; after a failed read the last listing stays under a `⚠ backlog: <reason>` line), and a force-directed dependency graph on a pannable canvas (drag a node, click or arrows to pick, drag empty space or shift+arrows to pan, `+`/`-` zoom, `0` fit; the desktop places each run of the drawing at its cell; VS Code and mobile get the backlog list). | `ai/lib/worktree.mjs resolve-session`, the plan file, `src/cli.ts list --json --all` (pane open only) |
| `pager-view` | `✉ <name>`, a `N new` chip and the last message under the pm line, the live count pinned right — mail since `/pager` was last on screen. `/pager` opens the chats: a two-line row per peer this session has talked with (newest first, with its unread count); peers without messages are not listed. `j`/`k` and `o` (or a click on a name) open a room drawn as a transcript — the peer's runs under a `● name  HH:MM` line, this session's beside a `▎` bar, bodies in Markdown, a `new` rule above the first unread message, where the room opens; the newest and unread messages are whole and older ones fold past 8 lines (`e` unfolds them all); `b` in the bottom bar goes back. | `pager whoami`, `pager ls -json --session` (ids only), `pager export`, `pager who` |

- **What they show and how** is `mods/design-contract.md` (experience and the
  Console interface system: a tab strip, chips, one focal card per view, pager
  rooms as a transcript, a key bar; one accent per meaning).
- **Band order** is the `CLAUDE_CODE_PLUGIN_DIRS` order: the first entry is the
  outer hook and draws on top, so pm-band comes first.
- **I/O never runs while drawing.** Events and timers refresh `$.state`;
  `ui.render` only reads it. A refresh is single-flight and tagged with the
  session id, so one begun under another session is dropped. Every mod also
  clears its view as soon as `session.load` settles (`/clear`, `/resume`,
  `/branch`), and compares the id every second for a change that comes with no
  event. The gaebu mod checks the id once more before it adds the card to the
  system prompt, and after a failed card read it keeps the last card there under
  a single `[STALE]` line.
- **The pager badge's baseline** is in `$.store` per session id: a reload keeps
  it, a new session starts its own, and mail from before the first look is not
  new. It is the badge's own notion of "seen"; pager's delivery state is untouched.
  Each room's last-read mark sits beside it (`seen:<session>`): opening a room
  clears that room's count, while the band badge still clears on `/pager`.
  Mail counts as read only while the pane is on screen: behind another tab, or in
  a pane the surface has not placed, it stays new. Old marks are never pruned
  from `$.store`, which holds 4 MiB; a session's marks grow with its rooms.
- **`pager export` has no filter**, so a whole read streams the entire store
  (6 MB and 34 ms on 2026-12-30) and keeps this session's messages: every one is
  counted, and each chat keeps its newest 60 bodies. While `/pager` is on screen
  every 5-second poll does that. Otherwise a poll runs only `pager ls -json`, and
  the whole read waits for a change in the ids received, a failed read, or a
  minute; mail sent, ages and the live count can lag by that minute.
- **The step grammar** is pm's: `ai/skills/backlog/src/ops.ts` `planStep`. Change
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
The final gate runs `claude plugin test` for each mod you edited but type-checks
none, so run `tsc -p <mod folder>` yourself.
