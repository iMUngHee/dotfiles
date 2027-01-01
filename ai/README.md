# Shared AI Assistant Config — `~/.config/ai/`

Single source of truth for **tool-agnostic** rules, memory, and skills shared between [Claude Code](https://claude.ai/code) and [Codex CLI](https://developers.openai.com/codex/). The orchestrator deploys each piece into the right place for each tool.

## Structure

```
ai/
├── PERSONAL.md                 # Collaboration rules (addressing, response style, etc.)
├── guardrails.md               # Verification and session boundaries
├── AGENTS.manifest             # Concat order for ~/.codex/AGENTS.md build
├── evals/                      # Replay synthetic failures against rule variants. See evals/README.md for the manual runner.
├── rules/                      # Shared session rules
├── memory/                     # Shared notes and local references
│   └── private/                # gitignored (sensitive references, internal scan rules)
├── skills/                     # Skills usable from any AI assistant
│   └── private/                # gitignored (sensitive workflows: kafdrop-hunt)
├── tests/                      # Checks spanning clients and repository directories, including the frontmatter Go module
├── scripts/
│   ├── tests/                  # Bootstrap, sync, vendor and harness statistics
│   ├── bootstrap.sh            # Orchestrator — calls claude/ + codex/ bootstrap
│   ├── harness-stats.mjs       # Run node ai/scripts/harness-stats.mjs --help to compare local rework, questions and skill use
│   ├── sync-back.sh            # Run by hand — copies Claude settings back into the repo, checks AGENTS.manifest; `--check` only reports
│   ├── vendor.sh               # Run by hand and after every pull — checks / syncs the vendored code in vendor.manifest, outside the repo
│   └── vendor.manifest         # What vendor.sh manages; machine-only entries live outside the repo
└── lib/
    ├── worktree.mjs            # Managed-worktree and session-binding engine (design, backlog, prompt hooks)
    ├── owner-lock.mjs          # Token-owned directory lock shared by the engine and the backlog store
    ├── repo-suites.sh          # Which test a changed file runs, at Stop and in an agent's commit; a new script needs a line here or a reason in tests/repo-suites.test.mjs
    ├── publish-guard.sh        # Publication checks backed by publish-guard.mjs, shell-commands.mjs and publish-rules.txt
    ├── tests/                  # Engine, locking, publication, session and suite selection tests
    └── verify-no-residual-tokens.sh
```

Put shared programs in `ai/lib/`. Keep their tests in `ai/lib/tests/`, script tests in `ai/scripts/tests/` and skill tests in the skill's `tests/` folder.
Use `ai/tests/` for checks shared across directories. Run `git ls-files | bash ai/lib/repo-suites.sh run` from the repository root to select the same suites as CI. CI runs a failed test once more; one that then passes is listed as a warning.

## Token substitution

Files under `ai/` use double-mustache placeholders for tool-varying paths/names. These are the supported substitutions.

| Token | Claude Code | Codex CLI |
|---|---|---|
| `{{TOOL_HOME}}` | `~/.claude` | `~/.codex` |
| `{{TOOL_NAME}}` | `Claude Code` | `Codex CLI` |
| `{{TOOL_NAME_LC}}` | `claude` | `codex` |
| `{{INSTRUCTIONS_FILE}}` | `CLAUDE.md` | `AGENTS.md` |
| `{{CONFIG_FILE}}` | `settings.json` | `config.toml` |
| `{{PLAN_DIR}}` | `.agents/plans` | `.agents/plans` |
| `{{STATE_DIR}}` | `.agents/state` | `.agents/state` |

Codex's AGENTS.md is built by sed-expanding these tokens at concat time (decisive). Claude's deploy keeps tokens intact and the model handles substitution in-context (live-validated 5/5 on tool calls).

Shared skill artifacts use repo-local `.agents/plans`, `.agents/state`, and `.agents/tasks/<KEY>/` (per-task backlog/closed/memory — the task-first pm model; kept out of git). Codex skill discovery uses `.agents/skills`; keep all of these as siblings, never inside `.agents/skills`.

## Project-management loop (pm-*)

Three shared skills form one project-management system over those `.agents/` artifacts:

```
(retro · memory | backlog · items)  ──▶  design · plan
        ▲______________________________________│
        retro closes the loop: plan done → close backlog item, harvest defers + decisions
```

`backlog` owns the task-first backlog (`.agents/tasks/<KEY>/{backlog,closed}.md`, derived cross-task views — no single ROADMAP.md), `retro` owns per-task memory (`.agents/tasks/<KEY>/memory.md`) and the done transition, `design` reads both and owns the plan. All `tasks/*` writes go through the `pm` CLI (lock + atomic write). On Claude Code, `/pm` (the `pm-band` mod) shows the plan steps and the backlog.

Run `~/.config/ai/skills/backlog/pm list` from a project. The launcher uses `src/cli.ts`.
Run `npm test` in `ai/skills/backlog` for the tests in `tests/`. After upgrading, reopen
existing sessions so they discover the new skill path. If the former skill directory
contains only an untracked `node_modules/`, that dependency cache can be removed.

## The tools around this config

Six programs with their own repositories under `github.com/iMUngHee`. Pick by the situation, then
see whether it is there: `command -v`, or the app itself for pager-box. When it is not installed,
say so before proposing it.

| Tool | Situation | Needs | Installed by |
|---|---|---|---|
| pager | Sessions on one machine have to tell each other something. | nothing | the package layer; hooks deliver the mail |
| gaebu | Several sessions work as a team, with duties, holds and one Schedule. | pager | the package layer; hooks show the position card |
| meolli | The person is away from the terminal and has to read, choose or answer on Discord. | pager, a Discord bot | hand, then `meolli discord setup` |
| switchboard | Sessions on two machines exchange pager mail for longer than one round. It repeats the relay over ssh, so do not write a loop for that. | pager on both machines; itself only on the one that can reach the other, so look there too. `pager peer ls` lists the paired stores, of which `discord` is meolli. | hand, with `GOBIN=~/.local/bin` |
| pager-box | The person reads, answers or signs pager mail on a Mac. | pager | hand, macOS only |
| gosanja | [Follow a feature](skills/gosanja/SKILL.md) across responsibilities, explain an algorithm in the viewer, trace impact, compare versions, or check structural rules. | an adapter or a matching snapshot for indexed evidence | skill by AI deploy, CLI and viewer from the Gosanja checkout |

pager is the floor and needs none of the others. Without it, gaebu still shows cards but its command
line refuses every change, the meolli service cannot start, and switchboard and pager-box have no
mail. gosanja depends on none of them. The hooks here skip pager or gaebu when it is absent.

## Deploy model

| Source | Claude target | Codex target |
|---|---|---|
| `ai/*.md` | `~/.claude/<file>` symlink | concat → `~/.codex/AGENTS.md` |
| `ai/rules/*.md` | `~/.claude/rules/<file>` symlink | included in AGENTS.md |
| `ai/memory/*.md` | `~/.claude/memory/<file>` symlink | included in AGENTS.md |
| `ai/memory/private/*.md` | `~/.claude/memory/private/<file>` symlink (gitignored) | read on demand only |
| `ai/skills/*/` | `~/.claude/skills/<name>/` symlink | `~/.agents/skills/<name>/` symlink |
| `ai/skills/private/*/` | same overlay | same overlay |

`~/.claude/MEMORY.md` and `~/.codex/AGENTS.md` are **auto-generated**. They carry an `AUTO-GENERATED` header. Do not edit them — edit the source files in `ai/` (or `claude/`, `codex/` for tool-only content) and re-run bootstrap.

## Instruction loading

Before editing the code quality rule, repeat the [wording comparison](evals/code-quality.md).

Claude imports PERSONAL.md and guardrails.md from its copied entry point and reads
the shared and native rules through symlinks. The generated MEMORY.md is a reference
index. Consult it when a task calls for local context. Codex builds one file from
the same shared sources and its own DEVGUARD.md. Compare the deployed files, counting
each Claude import once and including native instructions.

## Skill naming

Both tools share `browser`, `product-craft`, `korean-wording`,
`project-bootstrap`, `advanced-verification`, `principles`, `design`,
`gaebu-rules`, `backlog`, `squad`, `summon`, `retro` and `video`. Claude adds `ask-codex` and
Codex adds `ask-claude`.

Tool-specific skill directories use native prefixes for ownership:

- `claude/skills/claude-<id>/`
- `codex/skills/codex-<id>/`

The `SKILL.md` frontmatter `name:` is the user-facing invocation/display name. It may omit the native prefix when the shorter name is clear and does not conflict in that tool's deployed skill scope. Example: `codex/skills/codex-ask-claude/SKILL.md` uses `name: ask-claude`. (A skill that is identical across tools belongs in `ai/skills/<name>/` instead — e.g. `ai/skills/principles/`.)

## AGENTS.manifest

List each shared instruction in reading order. Keep private notes out of the manifest.
The Codex builder skips private memory entries even in old manifests. Neither tool
needs the contents of a local note until a task calls for it.

`ai/scripts/sync-back.sh` warns about manifest drift, and fails on it with `--strict`. It also writes, unless `--check` is given: see [Orchestrator](#orchestrator).

## 3-tier classification

When adding new content, decide where it belongs:

- `ai/`: tool-agnostic. No dependence on one tool's own systems: custom slash commands, subagent dispatch, `EnterPlanMode`/`EnterWorktree`, `~/.claude/`-only paths. Two things are not dependencies: `/<name>` written as shorthand for a shared skill (read it as "the `<name>` skill" on either tool), and a per-tool note beside a tool-neutral instruction.
- `claude/`: depends on Claude-specific systems (subagents, custom slash commands, hooks, settings.json permissions). Files in its `rules/`, `memory/` and `skills/` carry a `claude-` prefix; other folders do not.
- `codex/`: depends on Codex-specific systems (sandbox modes, `codex exec`, `~/.agents/skills/` discovery, `[mcp_servers.*]`). The same three folders carry a `codex-` prefix.

If unsure, default to `ai/` and tokenize tool-specific paths/names.

## Orchestrator

```bash
ai/scripts/bootstrap.sh           # default: backup + deploy + sanity
ai/scripts/bootstrap.sh --no-backup
ai/scripts/bootstrap.sh --no-cleanup-backups
```

`ai/scripts/sync-back.sh [--strict]` runs Claude's sync-back, which copies the keys the repo tracks from `~/.claude/settings.json` into `claude/settings.json` and then checks AGENTS.manifest; `--strict` makes manifest drift fail. `--check` writes nothing and names the settings that differ; `githooks/pre-commit` runs that. Run it without `--check` when you want a setting changed on this machine in the repo. Codex has no counterpart: `~/.codex/config.toml` keeps its local values and the template is edited by hand.

## Vendored dependencies

Third-party code this config uses but does not carry. `ai/scripts/vendor.manifest` lists it (the format and the kinds are described at the top of that file) and `ai/scripts/vendor.sh` installs and checks it under `~/.local/share/ai-vendor/<name>` (override with `AI_VENDOR_DIR`).

```
vendor.sh                     # check (read-only): installed vs upstream, one row per entry
vendor.sh sync eli5 a2ui      # install / update by name; name@ref overrides the ref for one run
vendor.sh sync --all
```

| Kind | What it is | Used for |
|---|---|---|
| `release` | a git tag or commit, read in place | research-visuals for charts, diagrams and illustrations |
| `skill` | the same, plus a link into `~/.claude/skills` and `~/.agents/skills` | eli5, upstream DreambigOu/ELI5 verbatim; a2ui, upstream a2ui-project/a2ui's agent skill verbatim; statechart from pstack in cursor/plugins (MIT, `pstack/LICENSE`); impeccable, upstream pbakaus/impeccable's released Claude skill verbatim (Apache-2.0); motion-design, upstream LottieFiles/motion-design-skill verbatim (MIT) |
| `npm` | a package whose own installer does the work | REA supplies a CLI and the reverse-engineer-anything skill. The [browser skill](skills/browser/SKILL.md) uses agent-browser for Chromium and chrome-devtools-mcp for background tabs, sign-in and the Puppeteer live loop. Manual MCP registration uses `--no-usage-statistics --no-performance-crux` and `CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1`. |
| `source` | a checkout, cloned when missing and only ever built afterwards | machine-only entries |

Machine-only entries — internal hosts, MCP servers carrying local patches — go in `~/.local/share/ai-vendor/private.manifest`: same format, outside this repo on purpose, so nothing in it can be committed by accident. vendor.sh never changes an existing `source` checkout: `sync` only runs its build there, and `check` reads it with lock-free, read-only git.

`impeccable` is pinned to an exact `skill-v` release tag, because upstream `main` keeps an older copy of the skill in its tool folders. It stays at 4.13.19: by 4.13.22 the skill stops before its first design to ask whether to share usage. Upstream builds one copy per tool; the manifest links the Claude copy (`.claude/skills/impeccable`) into both tools. Its scripts resolve from its own directory, so both tools can run it, though Codex sees `/impeccable` where its own copy says `$impeccable`. The link installs the skill only: upstream's five `impeccable-*` subagents and its detector hooks are not installed, so delegated steps use the skill's `reference/degraded/` fallbacks and the detector runs only when called. When no engine binary is already present, its launcher downloads one and verifies it against the `engine-checksums.txt` shipped in the pinned skill. It reads only its own `PRODUCT.md` and `DESIGN.md` (project root, `.agents/context/`, `docs/`, then `IMPECCABLE_CONTEXT_DIR`) and writes `.impeccable/` at the project root, with no setting to read another file in their place; `product-craft` names it and tells it to use `design-contract.md` instead.

`motion-design` is text only and gives `video` its craft: staging, easing, choreography. Upstream has no release tags, so it is pinned to a commit. It suggests connecting LottieFiles' hosted Creator MCP when someone asks for a file; `video` exports on this machine instead.

`statechart` keeps `disable-model-invocation: true`, so it runs only when named (`/statechart`). It model-checks TLA+ with TLC: on first use it installs Temurin and a checksum-pinned `tla2tools.jar` through mise (in the Brewfile and `windows/packages.ps1`; on Arch the Omarchy base provides it and `arch/bootstrap.sh` uses it when present), or uses `TLA2TOOLS` when that is set, with `JAVA` or else the `java` on PATH. It also draws a Lean 4 proof, for the one Lean release it was built against, and installs that release when none is present; elaborating a proof runs the package's own code. On macOS mise only pins toolchains: it is not activated in the shell, and fnm owns node.

`bootstrap.sh` never calls it, so deploys stay offline-safe. Every pull in the main checkout does: `githooks/post-merge` (and `post-rewrite` after a rebase pull) runs `check`, prints the table and syncs the `update` and `missing` rows by name. A pinned entry moves only when the manifest does, with one exception: when upstream re-points the pinned tag itself the row reads `update (tag moved)` and the hook syncs it like any other update. Otherwise an `upstream moved` or `latest` note in its row is the cue to edit the manifest. A new machine needs `vendor.sh sync --all` once after bootstrap; until then every manifest entry is absent, and visual can still draw with local HTML and SVG. Lookups in `check` give up after `AI_VENDOR_TIMEOUT` seconds (a positive whole number, default 20) and print `unreachable` instead of hanging; `AI_VENDOR_DIR` must be absolute. On Windows run `windows\scripts\vendor.ps1`, which runs the same script under Git Bash.

If you previously ran `rea setup`, compare its copies of
`reverse-engineer-anything` in `~/.claude/skills` and `~/.agents/skills` with
the package's `skills/reverse-engineer-anything` directory. Move those copies
aside before syncing. Sync refuses to overwrite files you own.

Run `ai/scripts/vendor.sh sync rea` to install REA under
`${AI_VENDOR_DIR:-$HOME/.local/share/ai-vendor}/rea`. It links the bundled
`reverse-engineer-anything` skill for Claude and Codex and the CLI at
`~/.local/bin/rea`. Put that directory on PATH. Sync leaves both MCP
configurations alone. Avoid `rea setup` here because it registers a server
that starts with every session.

For an existing setup, save the provider paths from the old REA registration
before removing it. With the three paths exported, run this in Bash from a
trusted directory. Use only the settings for providers you have installed.

```sh
rea config --set "GHIDRA_INSTALL_DIR=$GHIDRA_INSTALL_DIR" --set "JAVA_HOME=$JAVA_HOME" --set "REA_JADX_MCP_JAR=$REA_JADX_MCP_JAR"
claude mcp remove --scope user rea
codex mcp remove rea
```

Use a supported Ghidra release, a full JDK 21 or newer and the JADX MCP JAR
from REA's Android guide. Check each path with `rea config --get NAME`.
Old `*.rea.backup*` files next to `~/.claude.json` and `~/.codex/config.toml`
are full copies with tokens, and some are readable by every user. Delete them.

Start a new session for the change to take effect. Use `rea --help` for
one-shot commands. When a task needs a persistent MCP connection, start just
that session with one of these commands from a shell where `rea` is on PATH.
For a client that cannot run the Bash link directly, use `node` as the
command and the absolute path of `node_modules/rea-agents/scripts/rea.mjs`
as its first argument before `mcp`.

```sh
claude --mcp-config '{"mcpServers":{"rea":{"command":"rea","args":["mcp"]}}}'
codex -c 'mcp_servers.rea={command="rea",args=["mcp"],startup_timeout_sec=30,tool_timeout_sec=450}'
```

If a sync reports a skill path as "not a working link to this skill", a real directory
is in the way (a Windows deploy without symlink rights copies instead of linking):
delete it and sync again. On Windows the links need Developer Mode.

### Still visuals

[visual](skills/visual/SKILL.md) is the shared entry point. The manifest pins [research-visuals](https://github.com/google-gemini/demolab/tree/19edd061dae1c4d792928177b7b8a16f0de8e7b6/skills/research-visuals) to a commit outside both skill lists. Codex generates text-free cutouts, including for Claude through a read-only call. The local renderer combines them with labels and data without a Gemini key.

## Decisions

`design` and `retro` run [growth.mjs](skills/project-bootstrap/scripts/growth.mjs), which names the check a growing repository needs next. It reads these lines, so keep their form.

- growth:main-gate installed at 250 (2026-12-31), full check 20 min: the commit hook runs the suites of an agent's change, and CI runs all of them on main
- growth:review installed at 1628 (2026-12-31): a session that did not write the change reviews it before it lands
- growth:stronger-tests declined at 10 (2026-12-31): a settings repository has little state to protect
