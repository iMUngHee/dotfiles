# Shared AI Assistant Config — `~/.config/ai/`

Single source of truth for **tool-agnostic** rules, memory, and skills shared between [Claude Code](https://claude.ai/code) and [Codex CLI](https://developers.openai.com/codex/). The orchestrator deploys each piece into the right place for each tool.

## Structure

```
ai/
├── PERSONAL.md                 # Collaboration rules (addressing, file modification, response style, etc.)
├── guardrails.md               # Verification, absence proofs, scope resolution, pre-implementation gate
├── AGENTS.manifest             # Concat order for ~/.codex/AGENTS.md build
├── evals/                      # Replay synthetic failures against rule variants. See evals/README.md for the manual runner.
├── rules/                      # Session rules — always-on unless `paths:`-scoped (see Rule load scope)
├── memory/                     # Tool-agnostic feedback memories
│   └── private/                # gitignored (sensitive references, internal scan rules)
├── skills/                     # Skills usable from any AI assistant
│   └── private/                # gitignored (sensitive workflows: kafdrop-hunt)
├── scripts/
│   ├── bootstrap.sh            # Orchestrator — calls claude/ + codex/ bootstrap
│   ├── sync-back.sh            # Run by hand — copies Claude settings back into the repo, checks AGENTS.manifest; `--check` only reports
│   ├── vendor.sh               # Run by hand and after every pull — checks / syncs the vendored code in vendor.manifest, outside the repo
│   └── vendor.manifest         # What vendor.sh manages; machine-only entries live outside the repo
└── lib/
    ├── worktree.mjs            # Managed-worktree and session-binding engine (worktree skill, prompt hooks)
    ├── owner-lock.mjs          # Token-owned directory lock shared by the engine and the pm-roadmap store
    ├── repo-suites.sh          # Which test a changed file runs, at Stop and in an agent's commit; a new script needs a line here or a reason in repo-suites.test.mjs
    ├── *.test.mjs              # Contract and engine tests (`node --test ai/lib/*.test.mjs`)
    ├── project-bootstrap-fixture.mjs     # Throwaway repositories for the project-bootstrap tests
    ├── verify-no-residual-tokens.sh
    └── verify-agents-md-size.sh
```

## Token substitution

Files under `ai/` use double-mustache placeholders for tool-varying paths/names. The model substitutes them at runtime per `memory/feedback_ai_config_structure.md`:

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
(retro · memory | pm-roadmap · backlog)  ──▶  design · plan
        ▲_________________________________________│
        retro closes the loop: plan done → close backlog item, harvest defers + decisions
```

`pm-roadmap` owns the task-first backlog (`.agents/tasks/<KEY>/{backlog,closed}.md`, derived cross-task views — no single ROADMAP.md), `retro` owns per-task memory (`.agents/tasks/<KEY>/memory.md`) and the done transition, `design` reads both and owns the plan. All `tasks/*` writes go through the `pm-roadmap` CLI (lock + atomic write). On Claude Code, `/pm` (the `pm-band` mod) shows the plan steps and the backlog.

## Deploy model

| Source | Claude target | Codex target |
|---|---|---|
| `ai/*.md` | `~/.claude/<file>` symlink | concat → `~/.codex/AGENTS.md` |
| `ai/rules/*.md` | `~/.claude/rules/<file>` symlink | included in AGENTS.md |
| `ai/memory/*.md` | `~/.claude/memory/<file>` symlink | included in AGENTS.md |
| `ai/memory/private/*.md` | `~/.claude/memory/private/<file>` symlink (gitignored) | included in AGENTS.md (gitignored, local-only) |
| `ai/skills/*/` | `~/.claude/skills/<name>/` symlink | `~/.agents/skills/<name>/` symlink |
| `ai/skills/private/*/` | same overlay | same overlay |

`~/.claude/MEMORY.md` and `~/.codex/AGENTS.md` are **auto-generated**. They carry an `AUTO-GENERATED` header. Do not edit them — edit the source files in `ai/` (or `claude/`, `codex/` for tool-only content) and re-run bootstrap.

## Rule load scope

Deploying a rule is not the same as having it read. A file in `rules/` is loaded into every
Claude session by default; a `paths:` frontmatter block makes it **path-scoped**, and Claude
then loads it only when the session touches a file matching one of the globs:

```yaml
---
paths:
  - "**/*.test.*"
---
```

So the block is a load-time decision, not documentation. Omit it when the rule must hold no
matter what the session touches — `pager.md` and `code-review.md` depend on that.

**Codex has no equivalent.** `codex/scripts/bootstrap.sh` strips frontmatter before concat,
so every manifest entry is unconditionally present in `~/.codex/AGENTS.md`. A path-scoped
rule is narrow on Claude and always-on for Codex; write one only when that asymmetry is
acceptable.

Only `portability.md` is path-scoped today. Do not scope a rule that applies to any change:
`testing.md` and `rationalization.md` once had `paths:` lists, and a list of source
extensions always misses some (`.mjs` and `.ps1` were not in it).

## Skill naming

Tool-specific skill directories use native prefixes for ownership:

- `claude/skills/claude-<id>/`
- `codex/skills/codex-<id>/`

The `SKILL.md` frontmatter `name:` is the user-facing invocation/display name. It may omit the native prefix when the shorter name is clear and does not conflict in that tool's deployed skill scope. Example: `codex/skills/codex-ask-claude/SKILL.md` uses `name: ask-claude`. (A skill that is identical across tools belongs in `ai/skills/<name>/` instead — e.g. `ai/skills/worktree/`.)

## AGENTS.manifest

Codex sees no index file — it reads `AGENTS.md` body directly. `ai/AGENTS.manifest` declares the concat order. New `ai/*.md` files MUST be added to the manifest, otherwise Codex never sees them — except `ai/memory/private/*.md`, below. `feedback_ai_config_structure.md` MUST stay first in the memory section so Codex receives token rules before any token-using content.

Local `ai/memory/private/*.md` files are discovered automatically after the manifest entries and before the Codex-only addendum, with the same frontmatter stripping and token expansion. Keep private filenames out of the tracked manifest; files already listed there are included only once. Machines without private memory skip this step.

`ai/scripts/sync-back.sh` warns about manifest drift, and fails on it with `--strict`. It also writes, unless `--check` is given: see [Orchestrator](#orchestrator).

## 3-tier classification

When adding new content, decide where it belongs:

- `ai/`: tool-agnostic. No dependence on one tool's own systems: custom slash commands, subagent dispatch, `EnterPlanMode`/`EnterWorktree`, `~/.claude/`-only paths. Two things are not dependencies: `/<name>` written as shorthand for a shared skill (read it as "the `<name>` skill" on either tool), and a per-tool note beside a tool-neutral instruction — config-audit's test is to delete one tool from the file and see whether the advice still stands.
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
vendor.sh sync archify eli5   # install / update by name; name@ref overrides the ref for one run
vendor.sh sync --all
```

| Kind | What it is | Used for |
|---|---|---|
| `release` | a git tag or commit, read in place | archify, the diagram engine |
| `skill` | the same, plus a link into `~/.claude/skills` and `~/.agents/skills` | eli5, upstream DreambigOu/ELI5 verbatim; a2ui, upstream a2ui-project/a2ui's agent skill verbatim; statechart from pstack in cursor/plugins (MIT, `pstack/LICENSE`); impeccable, upstream pbakaus/impeccable's released Claude skill verbatim (Apache-2.0) |
| `npm` | a package whose own installer does the work | `rea setup` registers its MCP server and installs its skill. The [browser skill](skills/browser/SKILL.md) uses agent-browser for Chromium and chrome-devtools-mcp for background tabs, sign-in and the Puppeteer live loop. Manual MCP registration uses `--no-usage-statistics --no-performance-crux` and `CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1`. |
| `source` | a checkout, cloned when missing and only ever built afterwards | machine-only entries |

Machine-only entries — internal hosts, MCP servers carrying local patches — go in `~/.local/share/ai-vendor/private.manifest`: same format, outside this repo on purpose, so nothing in it can be committed by accident. vendor.sh never changes an existing `source` checkout: `sync` only runs its build there, and `check` reads it with lock-free, read-only git.

`impeccable` is pinned to an exact `skill-v` release tag, because upstream `main` keeps an older copy of the skill in its tool folders. Upstream builds one copy per tool; the manifest links the Claude copy (`.claude/skills/impeccable`) into both tools. Its scripts resolve from its own directory, so both tools can run it, though Codex sees `/impeccable` where its own copy says `$impeccable`. The link installs the skill only: upstream's five `impeccable-*` subagents and its detector hooks are not installed, so delegated steps use the skill's `reference/degraded/` fallbacks and the detector runs only when called. When no engine binary is already present, its launcher downloads one and verifies it against the `engine-checksums.txt` shipped in the pinned skill. It reads only its own `PRODUCT.md` and `DESIGN.md` (project root, `.agents/context/`, `docs/`, then `IMPECCABLE_CONTEXT_DIR`) and writes `.impeccable/` at the project root, with no setting to read another file in their place; `product-craft` names it and tells it to use `design-contract.md` instead.

`statechart` keeps `disable-model-invocation: true`, so it runs only when named (`/statechart`). It model-checks TLA+ with TLC: on first use it installs Temurin 25 and a checksum-pinned `tla2tools.jar` through mise (in the Brewfile and `windows/packages.ps1`; on Arch the Omarchy base provides it and `arch/bootstrap.sh` uses it when present), or uses `TLA2TOOLS` when that is set, with `JAVA` or else the `java` on PATH. On macOS mise only pins toolchains: it is not activated in the shell, and fnm owns node.

`bootstrap.sh` never calls it, so deploys stay offline-safe. Every pull in the main checkout does: `githooks/post-merge` (and `post-rewrite` after a rebase pull) runs `check`, prints the table and syncs the `update` and `missing` rows by name. A pinned entry moves only when the manifest does, with one exception: when upstream re-points the pinned tag itself the row reads `update (tag moved)` and the hook syncs it like any other update. Otherwise an `upstream moved` or `latest` note in its row is the cue to edit the manifest. A new machine needs `vendor.sh sync --all` once after bootstrap; until then every manifest entry is absent, and the diagram router falls back to Mermaid. Lookups in `check` give up after `AI_VENDOR_TIMEOUT` seconds (a positive whole number, default 20) and print `unreachable` instead of hanging; `AI_VENDOR_DIR` must be absolute. On Windows run `windows\scripts\vendor.ps1`, which runs the same script under Git Bash.

REA installs under `${AI_VENDOR_DIR:-$HOME/.local/share/ai-vendor}/rea`. The sync runs
`setup --yes` from that installed package, so both MCP clients use the same
entrypoint after an update. To preview registration after the package is
installed, run `node` with `node_modules/rea-agents/scripts/rea.mjs` from that
prefix, followed by `setup --client claude_code --client codex --dry-run`.
Automatic sync uses the hook's environment. Export provider variables when
syncing explicitly if setup needs them.

A registration created by `npx` may still point into its version-specific
cache. Verify that the launcher resolves to the expected `rea-agents`
package, then point its first argument at the installed entrypoint once.
Keep the runtime, `mcp` argument, provider environment and client options.
REA's setup checks ownership before refreshing either registration.

For native and APK analysis, export `GHIDRA_INSTALL_DIR`, `JAVA_HOME` and
`REA_JADX_MCP_JAR` before `vendor.sh sync rea`: a Ghidra release supported by the
installed REA version, a full JDK 21 or newer, and the JADX MCP JAR pinned by REA's
Android guide. The installed REA command with `doctor --client claude_code --client codex`
shows what it found.

REA keeps full copies of `~/.claude.json` and `~/.codex/config.toml` next to them as
`*.rea.backup*`, MCP tokens included. Some of the Codex copies were created
world-readable, so run `chmod 600 ~/.codex/config.toml.rea.backup*` after a sync.

If a sync reports a skill path as "not a working link to this skill", a real directory
is in the way (a Windows deploy without symlink rights copies instead of linking):
delete it and sync again. On Windows the links need Developer Mode.

### Diagram engine

`ai/skills/diagram` is a router: Mermaid by default (and for ERD/class/gantt), archify only when a polished, shareable, interactive technical HTML is asked for. archify is deliberately **not** a skill in either tool: vendor.sh clones it as a `release` entry, outside `~/.claude/skills` and `~/.agents/skills`, so the skill listing carries only the router's description and the engine's own SKILL.md is read on demand. Its ref follows release tags (`v*`), never the dev `main`; write an exact tag in the manifest to pin. archify's own update notice stays on: its receipts carry an update check it caches for a day, and it never installs anything — when it fires, the router points at `vendor.sh sync archify`. Hosts without a shell (Claude Cowork, the Codex desktop app) always get the Mermaid route. Evaluated and not adopted on 2026-09-07: cathrynlavery/diagram-design (hand-placed SVG, ~1,000 instruction lines per diagram).

