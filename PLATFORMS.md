# Platforms

This config deploys to macOS, Linux and Windows (Git Bash, plus PowerShell for
`windows/`). A change run on one of them is only reasoned about on the others.
This file is where that gap is written down: what to run on each machine, what
each platform does differently, and which checks are still owed.

## After a pull, on any machine

The pstack skills `correct`, `create-formal-verification-skill` and
`maintain-formal-verification-skill` are no longer vendored (`statechart` stays), and
`vendor.sh` does not remove dropped entries. Where they were synced, delete each one's
two skill links and its clone (in Git Bash on Windows):
`for s in correct create-formal-verification-skill maintain-formal-verification-skill; do rm -f ~/.claude/skills/$s ~/.agents/skills/$s; rm -rf "${AI_VENDOR_DIR:-$HOME/.local/share/ai-vendor}/$s"; done`.
The macOS machine was cleaned 2026-11-24.

The copied Gaebu mod and the body of `ai/skills/gaebu-rules/SKILL.md` (Gaebu's
`rules/gaebu.md`) come from Gaebu 0.11.0 (`505cfbf`); `ai/rules/gaebu.md` only
says when to load that skill. The skill has agents record a reply with
`gaebu answer <id> --evidence`, which 0.10.0 refuses, so upgrade the binary with
the pull. Since 0.10.0 Gaebu reads `pager who --all` and sends notices with pager's `--event`
and `--kind` (`gaebu stalled --notify` also with `--automation`), so upgrade
pager to 0.8.0 or later first. pager 0.8.0
moves its database to schema 6, which older pagers cannot open. Upgrade both
binaries explicitly: Windows uses
`pwsh -File ~/.config/windows/scripts/install-pager.ps1 -Force`, then
`pwsh -File ~/.config/windows/scripts/install-gaebu.ps1 -Force`; macOS/Linux use
`make reinstall` in a pager checkout (or
`GOBIN=~/.local/bin go install github.com/iMUngHee/pager/cmd/pager@latest`), then
`cargo install --git https://github.com/iMUngHee/gaebu --locked --force --root ~/.local gaebu`.
Restart every session hosting `pager mcp` or `gaebu mcp` after both upgrades
so the processes and their tool catalogs use the new releases. The first gaebu
runtime write migrates schema 1–5 to schema 6 and keeps the original as
`state.v<N>.json`; older binaries cannot read it. Archive history above 64 MiB
per Schedule or team stream is deleted by default (`GAEBU_ARCHIVE_LIMIT_MIB`).
On Linux (2026-12-24, Claude Code 2.1.357) the copied mod's 32 native engine
tests pass and `tsc -p claude/mods/gaebu` reports 0 errors. Run those mod
tests on macOS after pulling (they passed on Windows 2026-12-26); physical
terminal fonts, theme contrast and focus behavior remain pending.

`ai/scripts/bootstrap.sh` points the global git config's includes for
`github.com/iMUngHee` remotes (https, scp-style and ssh://) at the tracked
`git/config-personal`, so commits there are `iMUngHee <unghee66@gmail.com>`
whatever the machine's own `[user]` says. A `~/.gitconfig-personal` an
earlier include named is then unused and can be deleted. Check with
`git var GIT_AUTHOR_IDENT` inside any iMUngHee clone. Verified on macOS on
2026-11-16 for all three remote forms; Linux and Windows run the same step
on their next pull.

The post-merge hook (post-rewrite after a rebase pull) re-runs bootstrap and
syncs vendored entries that `vendor.sh check` reports as `update` or `missing`,
but it installs no npm dependencies. On a
new machine, or after a pull that changes a pm package's lockfile, run `npm ci`
in that package first.

It builds no binaries either: pager and gaebu, which the hooks call bare, come
from the package layer (`~/.config/bootstrap.sh`, `windows/bootstrap.ps1`). On a
machine that predates that step, build them once, then deploy again so the
gaebu MCP server is registered:

```bash
bash -c '. ~/.config/lib/agent-clis.sh && ensure_pager && ensure_gaebu'   # macOS / Linux
bash ~/.config/ai/scripts/bootstrap.sh
```

On Windows: `pwsh -File ~/.config/windows/scripts/install-gaebu.ps1` (pager:
`install-pager.ps1`), then the bootstrap line above under Git Bash. Then:

```bash
bash ~/.config/ai/scripts/vendor.sh                      # every row ok / ok (pinned)
node --test ~/.config/ai/lib/*.test.mjs                  # 0 fail; skips name their platform
(cd ~/.config/ai/skills/pm-roadmap && npm ci && npm test) # typecheck + suite
(cd ~/.config/ai/skills/pm-context && npm ci && npm test)
claude plugin test ~/.config/claude/mods/pm-band         # likewise pager-view
```

`tsc -p claude/mods/<mod>` needs a TypeScript; `ai/skills/pm-roadmap/node_modules/.bin/tsc`
works when none is installed. The `config-audit` skill checks the deployed tool homes.

If a pull changes Codex hook definitions (including matchers), open the Codex TUI
on **each machine** and review/trust the new or changed hooks. Trust is local;
bootstrap does not grant it. Codex 0.163.0 headless `codex exec` can silently skip
untrusted hooks, so exit 0 alone is not hook verification. Grant trust in the TUI;
reserve `--dangerously-bypass-hook-trust` for controlled, explicitly authorized
integration tests. See `codex/README.md` for the output contract and review details.
If an old startup warning remains after the configuration was fixed, restart the
shared server through `/daemon` and check again; connected sessions may be interrupted.

## macOS

- `/bin/bash` is 3.2 and the coreutils are BSD; see `ai/rules/portability.md`.
- Some tests run only here and on Linux. They are skipped on Windows with the
  reason in the skip message (e.g. a backslash inside a filename in
  `ai/lib/raw-tool-input-hooks.test.mjs`).
- The Codex `workspace-local-sockets` permission profile (`codex/config.toml.template`)
  exists for the notifier socket and the tmux socket. It is opt-in:
  `codex -c 'default_permissions="workspace-local-sockets"'`. On Codex 0.163.0
  it does not work yet: the profile starts as workspace-write, but all three
  socket paths return EPERM because its allowlist never reaches Seatbelt
  (openai/codex#25416; the template comment has the details).
- The product-craft script tests and `fixtures/measure/browser.test.mjs` passed
  here on 2026-11-11 (Node 24.22.1, Chrome).

## Linux

- GNU coreutils, but scripts must still run on macOS; see `ai/rules/portability.md`.
- The same Unix-only tests as macOS run here. Run the suite as a normal user:
  `vendor.test.mjs` skips its unreadable-manifest test under root, where mode
  000 does not stop a read.
- The product-craft script tests and `fixtures/measure/browser.test.mjs` passed
  on a RHEL 9-compatible VM (Node 24.22.1, Chromium 156 at
  `/usr/bin/chromium-browser`) on 2026-11-11. A fixture that must not overflow
  sets its own `line-height`: the default line box depends on the installed
  font and was taller on that VM than on macOS.

## Windows

- **Developer Mode** must be on for an unelevated deploy (see
  `windows/README.md`). The bootstraps and `vendor.sh` set
  `MSYS=winsymlinks:nativestrict`, so without it a skill link fails loudly
  instead of silently becoming a copy.
- Run the suites from Git Bash. They are also meant to pass from a plain
  PowerShell; `ai/lib/vendor.test.mjs` is the one checked that way, with
  `MSYSTEM` unset.
- What Windows does differently, each found the hard way:
  - `Git\bin\bash.exe`, `sh.exe`, `git.exe` and `Git\cmd\git.exe` are
    launchers that always put `/mingw64/bin:/usr/bin` ahead of a child's PATH.
    The real `Git\mingw64\bin\git.exe` does the same when `MSYSTEM` is unset,
    as in a plain PowerShell. Either way a PATH shim in a test loses to Git's
    own binaries.
  - MSYS awk drops the CR before a newline and MSYS `basename` splits on a
    backslash, so CRLF and backslash bugs that exist on Unix do not reproduce
    here. Reproduce with `awk -v BINMODE=3`, or skip with a reason.
  - Tool payloads give paths with backslashes and in any letter case; the
    protect hooks normalize both.
  - `jq` writes CRLF; `git config` reads a backslash as an escape.
  - npm runs package scripts in `cmd.exe`: no `sh` loops, call node entry
    points (`node ./node_modules/tsx/dist/cli.mjs`).
- `/tmp` in a hook is Git Bash's mount of the user's temp directory; a native
  program such as Node reads it as `C:\tmp`. Convert with `cygpath -m /tmp`.
- Older deploys left copied skills; bootstrap moves them to
  `~/.claude/skill-backups/` and `~/.agents/skill-backups/`. Delete those once
  they hold nothing you need.
- The product-craft script tests (11) and `fixtures/measure/browser.test.mjs`
  (5, including a reference per candidate and the `#tiny` fixture's
  `line-height:1`) passed here on 2026-11-12 (Node 26.12.1, Edge). The Gaebu
  mod's 25 engine tests passed the same day with the type fixes from `5728ef2`.

### Verified on Windows 2026-11-03

- Pulled dotfiles through `781b5df`; the post-merge bootstrap regenerated the
  tool homes. Template-owned Codex hooks match after excluding machine-managed
  `hooks.state`; Claude's mod paths resolve after expanding `~`.
- `stop-hooks.test.mjs`: 29 passed, 16 skipped with platform reasons. Native
  Windows Node needs `cygpath -m` for executables found by Git Bash: spawning
  `/usr/bin/bash` directly fails with `ENOENT`. The GNU timeout process-tree
  cases and both tools' clippy/check fixtures passed after that conversion.
  Fixture process checks and cleanup also use MSYS `kill` on Windows because
  shell `$$`/`$!` values are not native Windows PIDs.
- Full `ai/lib` suite: 193 passed, 23 skipped, 0 failed. The pm-roadmap and
  pm-context suites passed 11 and 2 test files respectively; pager-view and
  pm-band passed 51 and 46 cases, and both mods typechecked. Vendor check
  passed after syncing the newly referenced pinned `rust-guidelines` checkout.
- Pager `61038ad`: `go test ./...` and `go vet ./...` passed. The installed
  binary's native Codex loop smoke passed: 47 working messages, 46 causal hops,
  idle wake suppression, important release delivery and duplicate protection;
  all 62 accepted records remained. This used isolated state and a local model
  fixture, not a real cross-machine relay. Existing resident MCP processes were
  not restarted; this evidence covers the installed binary and fresh hosts.

### Verified on 2026-10-28

- Synced through `0d790ed` and deployed with `windows/scripts/deploy-ai.ps1`.
  The generated instruction headers and size, Claude's copied instructions and
  native symlink, Windows Git Bash path, and every template-owned Codex hook
  key were checked. Machine-managed `hooks.state` is preserved by the merge.
  Automatic external-agent import sync is disabled in the template and deployed
  TOML, so bootstrap does not turn Claude chat imports back on.
- `node --test ai/lib/*.test.mjs`: 160 passed, 7 skipped with platform reasons.
  This includes private-memory expansion and stripping, manifest handling,
  native skill replacement, object/namespaced tool input, Unicode filenames,
  JSON hook feedback, and the machine-local Git filter. The private-memory
  assertion now compares the emitted path with Git Bash's actual `HOME`, not
  Node's native Windows spelling; `/tmp` aliases need more than slash replacement.
- Both pm packages passed `npm test`: 11 test files in `pm-roadmap`, including
  its typecheck, and 2 in `pm-context`. `claude plugin test` passed 46 cases in
  `pm-band` and 37 in `pager-view`.
- A statusline payload with `total_input_tokens: 203000` rendered `203k`
  without stderr. After bootstrap registered the new required smudge filter,
  real `git checkout-index` calls for `ghostty/config` and
  `aerospace/aerospace.toml` reproduced the working files.
- Pager upstream `cc0e844` passed `go test ./...`, `go vet ./...`, and the Windows
  installer smoke before local changes. Fix `2c0f00a` then passed the same checks
  and was reinstalled from its clean commit with Go 1.27.0. New ephemeral
  app-server sessions exchanged mail through new MCP processes with correct
  caller identity and inbox isolation; already-read wake prompts were blocked,
  unread mail still delivered, and the three test records were preserved.
  Codex CLI 0.163.0 and desktop host 0.165.0-alpha.1.2 supplied `_meta.threadId`.
  Linux and macOS Go builds compiled; their runtimes were not exercised.
- Replacing `pager.exe` does not replace resident `pager mcp` processes. Closing
  and reopening a Codex desktop window left the old shared server and its old
  MCP binaries running. Reconnect MCP or restart the shared app-server, and
  check process replacement; a server restart can interrupt connected chats.

### Verified on 2026-10-30

- Pager `ed6b0d2` passed `go test ./...`, `go vet ./...`, and Linux/amd64 and
  Darwin/arm64 cross-builds. The Windows installer rebuilt the clean commit;
  installed Go build metadata reports that revision and `vcs.modified=false`.
- Two fresh persisted Codex threads on desktop host `0.165.0-alpha.1.2` ran real
  host turns against a deterministic local Responses endpoint. Native hook
  registration and its trusted hash were checked explicitly. While one turn
  was busy, eight concurrent sender processes produced one queued pager wake.
  Legacy duplicates merged to one, other-thread wakes remained independent,
  and ordinary queued user input retained its ID and content.
- The installed binary repeated the same live test: MCP reads removed obsolete
  notifications; subsequent mail queued a new wake; native queue execution
  injected unread mail into the model request. Already-read delayed wakes were
  rejected before any model HTTP request. All 12 mail records remained stored.
  The model endpoint was a local fixture, not a cloud model service.
- Existing persistent MCP processes still require reconnecting after the binary
  replacement. A standalone helper's reload cannot replace MCP clients owned
  by another running app-server; closing a desktop window is not proof of it.

- Pager `eec3e39` replaced hourly/hop work quotas with a conservative idle-loop
  wake pause. Both peers must explicitly report fresh idle state with unchanged
  bodies, checkpoints and human epochs for two minutes. Missing/stale signals
  remain unknown and fail open; the guard is cooperative, not semantic proof.
  Result/failure/release events bypass pauses, are prioritized over update
  backlog, and can use event IDs to deduplicate retries. Mail is always stored.
- The installed clean `eec3e39` binary passed the native two-thread loop smoke
  test (`scripts/codex-loop-smoke.py`, Codex 0.165.0-alpha.1.2, local deterministic
  Responses provider). Real shell/MCP calls changed an actual artifact across
  47 messages / 46 causal hops without a pause. Idle ping-pong stopped waking
  with nine unread updates retained. A simulated GPU lease was then released
  by a real shell call; its release event reached the next model request ahead
  of that backlog, without a human epoch reset. Retrying the event before and
  after reading made one record/wake. All 61 accepted mail records remained.
- The installed binary also repeated the native queue suite: eight concurrent
  sends coalesced to one notification; ordinary queued user input survived;
  mid-turn reads cleared generated wakes and stale wakes made no model call.
  All 12 fixture records remained. Windows Go tests/vet and Linux/amd64 plus
  Darwin/arm64 cross-builds passed. A SQLite backup preceded real-store v4-to-v5
  migration; integrity was OK and all 295 baseline messages were preserved.
- Already-running MCP processes retained the old image after installation.
  Reconnect those clients to load new tool metadata/policy, or use the freshly
  installed CLI in ongoing work. Basic relay messages remain v1-compatible;
  typed/progress metadata and causal hops above three need upgraded v2 peers.

### Verified on 2026-11-04

- `stop-hooks.test.mjs`, the whole file, on macOS and on Linux (the VM, GNU
  sed 4.8, from a clone of its config carrying the same hooks): 55 passed,
  12 skipped with platform reasons, 0 failed. It includes the process-tree
  `portable_timeout`, the clippy/check `.rs` checker, the crate-edition
  `rustfmt` cases and the Stop block that must reach Claude on stderr.
- macOS: `ensure_gaebu` from `lib/agent-clis.sh` built gaebu into
  `~/.local/bin` (pager was present, so only its skip path ran), and the next
  `ai/scripts/bootstrap.sh` printed `Registered gaebu MCP server (user scope)`.

### Verified on 2026-11-05

- macOS, pager 0.6.0 and gaebu 0.2.2, `lib/agent-clis.sh` under
  `set -euo pipefail`: both skip paths print the release; a pre-0.6.0 pager
  falls back to its path; `ensure_pager`'s build path, into a temporary
  `LOCAL_BIN` with `~/.local/bin` off PATH, printed
  `pager built (pager 0.6.0 (v0.0.0-20261104113355-af6fc0ff4948))`.
  `ensure_gaebu` warned against a copy whose `plugin.json` said 0.2.1, stayed
  quiet at 0.2.2 and with no `plugin.json`, and never aborted the shell.
- macOS, pwsh 7 with `$ErrorActionPreference = 'Stop'`: `install-gaebu.ps1
  -BinDir <temp>` ran its skip path and warned only for a binary reporting
  0.2.1. `install-pager.ps1`'s final probe and its replaced-release capture
  ran against pager 0.6.0 and a pre-0.6.0 binary, which got the one-line
  warning and did not stop the script.

### Verified on 2026-11-10

- Windows PowerShell 5.1.26100 with `$ErrorActionPreference = 'Stop'`, in a
  temporary `USERPROFILE` with `Add-UserPath` stubbed so the user PATH was not
  touched: `install-pager.ps1` over pager `61038ad` (before 0.6.0) ran its
  skip path and ended in the one-line warning
  `'version' exited 1 (pager: unknown command "version")`, not a throw;
  `-Force` printed `built ... (replaced a pager before 0.6.0)` then
  `pager version -> pager 0.7.2 (v0.0.0-20261109085326-c18b7d5e52c3)`.
  `install-gaebu.ps1 -BinDir <temp>` warned for gaebu 0.2.1 against
  `plugin.json` 0.2.2 and stayed quiet for 0.2.2.
- Windows Git Bash, `lib/agent-clis.sh` under `set -euo pipefail` with the
  same pre-0.6.0 pager and gaebu 0.2.1 first on PATH: the pager skip path fell
  back to its path, `ensure_gaebu` warned for 0.2.1, stayed quiet for 0.2.2,
  and the shell survived both.
- Windows PowerShell 5.1.26100 and pwsh 7 on Windows, after rustup, cargo and
  probe output started going through `ConvertTo-StderrText`
  (`windows/lib/common.ps1`): a build printed cargo's progress with no
  `NativeCommandError` block, and a bad `-Git` or `-Toolchain` still ended in
  its warning. A `gaebu.exe` that writes `fake: boom` to stderr and exits 1
  made 5.1's final `--version` probe throw under Stop before the change;
  after it, both shells printed `WARN gaebu installed but '--version'
  exited 1 (fake: boom)` and went on, and the same fake as `pager.exe` gave
  the one-line `version` warning.
- macOS, after the post-merge bootstrap of `bbed085`:
  `~/.claude/rules/code-quality.md` is a symlink to `ai/rules/code-quality.md`
  (`cmp` identical), `~/.codex/AGENTS.md` contains the rule's whole body, and
  `tidy` is listed in both tools: in a live Claude Code 2.1.319 session's
  skill list, and in Codex CLI 0.167.0's `codex debug prompt-input` together
  with the `# Code Quality` section.
- Linux (the VM, after its own config repo took a port of `1c0cdee` and ran
  the post-merge bootstrap): the same three checks held. The rule's symlink is
  `cmp` identical, `~/.codex/AGENTS.md` (35063 B) contains its whole body, and
  `tidy` is listed by Claude Code 2.1.306 (`claude -p`) and in Codex CLI
  0.165.0's `codex debug prompt-input` with the `# Code Quality` section.
  Windows was checked on 2026-11-10 when `1c0cdee` was made, so this check
  is done on all three platforms.
- macOS, Node 24.22.1 with `/usr/bin/grep` (BSD grep 2.6.0-FreeBSD):
  `node --test codex/scripts/pre-commit-sensitive-scan.test.mjs` passed 7
  tests with zero failures and zero skips, including the exact `SHA-256`
  exception, a later ticket, token detection, staged-only and filename
  findings.

### Verified on Windows 2026-11-10: Codex desktop Pager names

- Codex CLI 0.167.0, desktop host 0.167.0-alpha.3.2 and Node 26.12.1:
  `node --test codex/hooks/pager-session-name.test.mjs` passed 17 tests with
  zero failures and zero skips, including both transports, mail preservation,
  exact-session checks, API errors and the total timeout.
- With the CLI daemon socket refusing connections, temporarily named the live
  desktop thread `pager-desktop-smoke`, invoked the naming adapter and read the
  thread again through the official API: `pager-desktop-smoke` -> `lapo`, exit 0
  and empty stderr. The person confirmed the desktop displayed `lapo`.
  An already open desktop window can retain the
  old title until it reads metadata again; the fallback does not emit a live
  desktop title event.
- The fallback exited without leaving an additional `codex.exe` process. Its
  short-lived stdio server needs neither a daemon restart nor a model turn.
- The sensitive-info scanner's seven native Windows regressions passed. Exact
  `SHA-256` notation passes while later ticket identifiers, filename findings,
  staged-only findings and token detection remain covered.

### Verified on Linux 2026-11-13: Codex runtime

- Codex CLI 0.167.2 and Node 26.13.1: the Pager, Stop and sensitive-info
  suites passed 73 tests with 12 intentional GNU-timeout skips. The scanner's
  three additional regressions failed before the NUL-delimited path fix and
  passed after it: all 10 scanner tests pass, including secrets in Unicode,
  quote and newline filenames.
- Renamed the live Codex thread, then invoked the naming adapter: both the
  normal proxy and a forced proxy failure restored the Pager alias with exit
  0 and empty stderr. The fallback used the real stdio app-server; the shared
  daemon stayed running.
- The actual Stop hook ran the selected repository checks and returned exit 0
  in 1.95 seconds with empty stdout and stderr.
- Codex bootstrap succeeded. Deployed hook registrations match the template;
  `hooks/list` reports all 11 enabled and trusted. Generated `AGENTS.md` matches
  its sources, includes the gaebu and code-quality rules, and the deployed
  `tidy` skill resolves to the shared source. `codex debug prompt-input` includes
  both rules and the `tidy` skill in the model-visible prompt.

### Verified on Linux 2026-11-13: Claude Stop and pending suites

- Node 26.12.0: `ai/lib/stop-hooks.test.mjs` passed 50 with 12 intentional
  GNU-timeout skips, including the three-suite `go` recorder assertion. The
  new `claude Stop formats a tracked Unicode filename` case failed against the
  old `stop-handler.sh`, which listed `한글.lua` octal-quoted, and passed once
  its git calls took `-c core.quotePath=false` like `stop-gate.sh`.
- `worktree` (40), `raw-tool-input-hooks` (41), `bootstrap-deploy` (14) and
  `sync-back-manifest` (6) passed with no failures; the whole `ai/lib` suite
  passed 232 with 12 skips.
- `go test -v -run TestRepoFrontmatterParses .` from
  `~/.claude/skills/config-audit/scripts` reported PASS, not SKIP, through the
  symlink.
- A payload with `context_window.used_percentage` 20.3 and
  `total_input_tokens` 203000 piped into `claude/extensions/statusline.sh`
  ended the context segment in `203k`.
- `ai/lib/shell-env.test.mjs` passed 10: `ensure_zshenv` rewrites an old
  managed block in place through a symlink with its mode kept, leaves a block
  without an end marker or an unwritable home unchanged with a warning, and
  `zsh/.zshenv` puts the shims right after the command-wrappers even behind a
  prepended directory. The four fixes it covers failed first. On this machine a
  non-interactive `zsh -c`, a bash it spawns, and one with `/usr/lib/git-core`
  prepended as git does for hooks resolve node to the mise shim (v26.13.1, was
  `/usr/bin/node` 26.12.0) while `claude` and `codex` stay on mise's
  command-wrappers; the interactive PATH order is unchanged.

### Verified on Windows 2026-12-26

- Node 26.12.1, Git Bash: `node --test ai/lib/*.test.mjs` passed 454 with 30
  skips and no failures in 157 s, inside the 300 s all Stop suites share.
  `project-bootstrap` had never reached the gate here: Node cannot spawn
  `/bin/bash`. Its `git grep -z`, `sha256sum`, pre-push and process-group cleanup
  behave as on Unix; native node grandchildren of a timed-out probe die too.
- `korean-wording` (37) passed, and the stdin call exits 1 for a hit and 0 for
  clean text. The candidate board's script tests passed 43 with 1 skip, and its 41
  dependency tests passed with Playwright pointed at the installed Edge.
- The post-edit hook passed `--edition 2024` for a CRLF crate, `cargo_edition`
  returned on a `//host/share` path, and Stop ran no `tsc` for an edited `.ts`.
- Claude Code 2.1.356: `claude plugin test` passed 32 cases in gaebu, 46 in pm-band
  and 54 in pager-view. Loading the gaebu mod beside a skill named `gaebu` failed
  with `"/gaebu" refused: it is the user's /gaebu`, which those tests cannot see.
  `tsc` on the mods was not checked: the engine had not written current types.
- pager 0.14.0 (`f5025b3`): `go vet` and `go test ./...` passed. gaebu 0.11.0
  (`505cfbf`): `cargo test --locked` passed on `x86_64-pc-windows-gnu`.
- Neovim 0.13.0 has every option the config now sets, and the `tlaplus` parser
  builds with the `zig cc` settings of `windows/profile.ps1`.

### Verified on Linux 2026-12-30: browser skill and library suites

- Omarchy (Arch), Node 26.14.0, Brave Origin 1.101.68, agent-browser 0.45.1 and
  chrome-devtools-mcp 1.17.0: the browser suite passed 113 with 1 Windows-only
  skip, and its `BROWSER_TEST_HEADED=1` case passed. `node --test
  ai/lib/*.test.mjs` passed 498 with 12 intentional GNU-timeout skips.
- Approved debugging, on an invisible Sway desktop with a disposable Brave Origin
  profile: `attach brave` showed the real "Allow remote debugging?" prompt once.
  agent-browser attached when Allow came after 10 s and the DevTools driver after
  30 s, and neither prompted again until `stop`. Cancel ended the command at
  once. Without an answer it ended after 60 s. Before `scripts/approval.js`
  agent-browser gave up after 5.1 s, so the same Allow had no effect.
- A running personal Brave Origin profile, agent-browser driver: one approval
  served two clients. A session cookie survived two session fetches, the second
  client could not close the first one's tab, the personal tabs stayed open, and
  `stop` left no connection to the debugging port.
- `stop` of a DevTools session took 10.1 s while the CLI call blocked the event
  loop and 0.2 s since it does not.
- `vendor.sh sync` of archify from v3.4.0 to v3.5.0, its checkout held for 2.5 s:
  2191 `packfile ... index unavailable` lines before the fetch waited for git's
  automatic maintenance, none after.

## Pending checks

Checks a change still owes on a platform it was not run on. Add one when you
cannot run something; remove it in the commit that records the result.

- [ ] **Windows / macOS / Linux** — check named attachments to a running
      Whale, Chrome, Edge and standard Brave against real profiles with
      user-approved debugging. Confirm profile locations, support for
      DevToolsActivePort, tab ownership and reconnect behavior after restart.
      Windows Edge 159 passed with a temporary debugging endpoint. Its
      approval prompt on a running personal profile still needs testing.
      Check background screenshots on a visible desktop without changing
      the active tab. Verify session fetch cleanup and attached headless
      captures on macOS.
      Check Brave Origin and Safari attachment on macOS. The suite does not
      redirect the profile there, so it skips the approval case.
      Brave Origin passed on Linux with a personal profile 2026-12-30.
- [ ] **Windows** — run `node --test ai/skills/browser/tests/agent.test.mjs` and
      `browser.test.mjs`. Named attachments now get their connection from the
      detached process in `scripts/approval.js`, and DevTools CLI calls no longer
      block. Check that no console window appears and that `stop` ends the
      process. Verified on Linux 2026-12-30.
- [ ] **macOS / Linux** — run `node --test --test-concurrency=1 ai/skills/browser/tests/*.test.mjs`
      with the pinned agent-browser native binary and Chrome DevTools CLI.
      Check Node 22.12+, executable permissions after vendor sync, and automatic
      headless operation on Debian and Ubuntu without a display. Verify Snap
      Chromium profile access and Brave Origin on Linux. On desktop repeat with
      `BROWSER_TEST_HEADED=1`. Check session continuity, saved login, tab
      isolation and live status/halt. Resume a loopback attachment and a
      temporary browser after 15 idle minutes, then stop both sessions.
      On macOS test default Safari and Whale
      routing, Safari Automation permissions, snapshots and controlled inputs.
      Check Brave Origin startup, approval reuse after an idle hour, stale
      session rejection after restart and tab ownership across concurrent attachments on Linux.
      Check dialog handling, multi-field input, Unicode insertion at the caret,
      upload, click confirmation, scoped progress waits, CLI status compatibility,
      screenshot scale, canvas gestures and native drag and drop in Chromium.
      Verify change summaries, text offsets, parallel reads from a single
      link list and delayed in-page navigation across supported desktops.
      Exercise grouped navigation, partial failures and popup handling. Check
      authorized email login only in a test account with a pre-signed-in inbox.
      Verify Whale startup on each supported desktop.
      The suite and its headed case passed on Arch with Brave Origin
      2026-12-30. Debian, Ubuntu, Snap and the idle waits were not checked.

- [ ] **macOS** — run `node --test ai/lib/*.test.mjs`: the project-bootstrap
      cases are now five files sharing `project-bootstrap-fixture.mjs`, its process
      cleanup case watches heartbeats instead of `pgrep`, and `sync-back.sh` keeps
      the repo's key order. Passed on Windows 2026-12-26 and Linux 2026-12-30.

- [ ] **Any machine** — open `/gaebu` in a live session after the `gaebu` skill
      became `gaebu-rules`. A headless Windows session listed the command again;
      the pane itself was not opened.

- [ ] **Windows (Git Bash)** — in a project that `project-bootstrap` set up, with
      symlinks unavailable, open Claude Code and Codex and check that both load the
      handwritten AGENTS.md / CLAUDE.md import layout. No test covers it.

- [ ] **macOS / Windows (Git Bash)** — run `node --test ai/lib/vendor.test.mjs`
      (passed on Windows 2026-12-26, before its git maintenance case) and sync two
      supported REA versions with `vendor.sh sync rea@<version>`.
      Both MCP registrations should keep the same installed entrypoint.

- [ ] **macOS** — run `node --test ai/lib/stop-hooks.test.mjs`:
      the Stop gate pass cache keys `git hash-object --stdin-paths` and
      `command -v` output, so check that both hooks still skip an unchanged
      tree and re-run after an edit. Verified on Linux 2026-11-28
      and Windows 2026-12-26.

- [ ] **Linux / Windows** — install elan (Arch: the `elan` script from
      https://github.com/leanprover/elan; Windows: its `elan-init.ps1`), then open
      a `.lean` file in a Lake project: `lean.nvim` must attach `leanls` and report
      an error for `theorem t : 1 = 2 := rfl`. In a repository whose `.mise.toml`
      pins `http:tla2tools`, `:TLC` in a `.tla` buffer must finish the model check.
      Only the Brewfile installs elan so far. Verified on macOS 2026-11-24.

- [ ] **Linux** — run `node --test ai/skills/product-craft/scripts/*.test.mjs`
      and, after `npm install --prefix ai/skills/product-craft`, `npm --prefix
      ai/skills/product-craft test`: the candidate board's path containment uses
      `path.sep` and `realpathSync`, and its static-file test creates symlinks, which
      Windows allows only with Developer Mode on. Both passed on macOS 2026-11-24 (Node
      24.22.1); Codex's workspace-write sandbox there refuses the board's listen with
      EPERM, so Codex sessions fall back to the viewer and a number.
- [ ] **macOS** — run `node --test ai/lib/worktree.test.mjs`: `stage-plan`
      now reads `--input -` and `--input /dev/stdin` from descriptor 0 so Windows
      can stage a piped plan. The new test and the whole `ai/lib` suite passed on
      Windows 2026-11-12 (Node 26.12.1) and Linux 2026-11-13 (Node 26.12.0).
- [ ] **macOS** — run `homebrew/bootstrap.sh` (or source `lib/shell-env.sh` and
      call `ensure_zshenv`): the existing `~/.zshenv` managed block must be
      refreshed to source `zsh/.zshenv`, and with no mise installed
      `zsh -c 'whence -p node'` must still give fnm's or Homebrew's node.
      Also run `node --test ai/lib/shell-env.test.mjs` (BSD awk and grep).
      Verified on Linux 2026-11-13 and, without its zsh cases, on Windows 2026-12-26.
- [ ] **macOS** — run `node --test ai/lib/stop-hooks.test.mjs`
      for `claude Stop formats a tracked Unicode filename`: `stop-handler.sh`
      now lists changed paths with `core.quotePath=false`. Passed on Linux
      2026-11-13 and Windows 2026-12-26.
- [ ] **macOS** — run the Codex pager-name SessionStart integration
      on Codex 0.167.0 with Node 22 or later. Review the changed hook in `/hooks`,
      start/resume a session, then `/rename other` and send a prompt. Verify
      the name returns to `pager whoami` and is visible via `thread-name`.
      Linux protocol/wrapper tests, actual TUI rename/next-prompt recovery,
      mail delivery and combined startup-wake smoke were covered before the
      desktop fallback; all current fixtures now run on native Windows too.
      On Windows 2026-11-08 (Codex 0.167.0, Node 26.12.1) the rename never ran:
      `spawn("codex")` cannot start npm's `codex.cmd` shim and failed with
      ENOENT, which the hook swallows. With the win32 shell spawn, running
      `pager-session-name.mjs` for a live session set its `thread_name` to the
      pager name (`~/.codex/session_index.jsonl`) and left no proxy process.
      With `NoDefaultCurrentDirectoryInExePath` unset, a `codex.cmd` planted in
      the working directory ran unless the shell starts in the hook's
      directory; a stub proxy that ignores EOF ended at the 3 s timeout
      (3096 ms) and outlived the hook.
      The TUI `/rename` was then restored to the pager name on the next prompt
      (observed by the person, 2026-11-08), so Windows is done. On macOS,
      rerun `node --test codex/hooks/pager-session-name.test.mjs` and
      exercise the new stdio fallback with the CLI daemon stopped. The current
      fallback and executable-lookup fixtures passed on Windows and Linux.

- [ ] **macOS** — run
      `node --test codex/scripts/pre-commit-sensitive-scan.test.mjs` for the
      NUL-delimited staged-path fix and the exact `UTF-16` and `UTF-32` ticket
      exceptions. All 11 cases passed on Linux; Windows passed 9 and skips
      filenames containing quotes or newlines (2026-12-26).

- [ ] **macOS and Linux (Bash)** — on a machine without pager and gaebu, run
      `bash -c '. ~/.config/lib/agent-clis.sh && ensure_pager && ensure_gaebu'`
      and check both build into `~/.local/bin` (`pager who`, `gaebu --version`),
      then that `bash ~/.config/ai/scripts/bootstrap.sh` prints `Registered gaebu
      MCP server`. On Windows 2026-11-04 only the skip path and the missing-tool
      warnings of `lib/agent-clis.sh` ran; `install-gaebu.ps1` ran its build,
      `-Force` swap and skip paths. On macOS 2026-11-04 the gaebu half passed
      (see Verified on 2026-11-04) and on 2026-11-05 pager's build path, into a
      temporary `LOCAL_BIN` (see Verified on 2026-11-05); Linux remains.
- [ ] **macOS** — a changed `.md` under the tiers now selects the
      config-audit Go suite, whose `TestRepoFrontmatterParses` parses every
      tier frontmatter. Run `node --test ai/lib/stop-hooks.test.mjs` (its
      fixture's `go` recorder and the three-suite assertion ran on
      Windows 2026-11-10 and Linux 2026-11-13), and `go test -v -run TestRepoFrontmatterParses .`
      from `~/.claude/skills/config-audit/scripts`: it must PASS, not SKIP,
      through the symlink.
- [ ] **Linux (Arch)** — run `buu` and check the pager step ends in
      `<release before> → <release after>`.
- [ ] **macOS and Linux (zsh)** — `zsh/.zshrc` puts `~/.local/bin` on PATH
      (`[ -d "$HOME/.local/bin" ] && export PATH="$HOME/.local/bin:$PATH"` in the
      `# $PATH` block), so the hooks find a bare `pager` and `gaebu`; check
      `command -v gaebu` in a new terminal.

- [ ] **Windows / Linux** — verify live hook completion and model-visible
      checker feedback after reviewing hook trust locally. Automated Windows
      coverage does not establish that a live host trusts or runs those hooks.
- [ ] **macOS** — run `ai/lib/bootstrap-deploy.test.mjs` and
      `ai/lib/raw-tool-input-hooks.test.mjs` for stable skill links, replacement
      failures and Codex command-extension boundaries. Verify macOS's BSD
      `mv -h` fallback (native Windows cases passed 2026-10-28).
- [ ] **Windows** — exercise native skill-link replacement with concurrent
      live readers; readable-link fixtures and unchanged-link identity passed,
      but concurrent readers were not exercised.
- [ ] **macOS** — run the object `patch`/`input`/`diff`, namespaced
      tool, and Unicode Stop filename regressions in
      `ai/lib/{raw-tool-input-hooks,stop-hooks}.test.mjs` (verified on Linux
      2026-10-21; also verified on Windows 2026-10-28).
- [ ] **macOS** — the machine-local smudge is now a script, not
      `cat`. Neither has Omarchy, so it only passes files through, but the
      filter is `required` and a failure there would stop every pull that
      touches `ghostty/config` or `aerospace/aerospace.toml`. Run
      `ai/lib/git-filter-machine-local.test.mjs` and one such pull after
      bootstrap re-registers the smudge (verified on Linux 2026-10-21;
      Windows filter tests and actual checkouts passed 2026-10-28).
- [ ] **Windows** — test pager's cross-machine relay transport against a real peer.
- [ ] **macOS / Linux** — run pager's runtime suite and session/MCP flows after
      `eec3e39`, including the native loop smoke; this machine only cross-compiled
      those targets.
- [ ] **macOS / Linux** — open a `/pager` room with unread in a real terminal:
      it opens with the `new` rule on top. That is `$.ui.scroll`, which no kit
      test reaches (`revealOf` covers only the decision after each answer); tmux
      on macOS 2026-11-02 painted rooms without unread only.
- [ ] **Windows / Linux** — open `/pager` in a real terminal and check every
      folded body (Korean prose, a code block, a heading) takes at most eight
      rows and `▾ N more lines` equals the rows unfolding adds. `foldOf` now
      models the terminal's wrap (wrap-ansi, trim off, hard), measured in tmux
      on macOS 2026-11-02 with Claude Code 2.1.316, where all fourteen test
      bodies matched; the Windows captures of 2026-10-30 predate it.
- [ ] **macOS** — once a Codex release fixes openai/codex#25416, re-check that
      the `workspace-local-sockets` profile reaches `/tmp/agent-notifier.sock`
      and the tmux socket (`72d2ba7`). On 0.163.0 it does not (see `## macOS`).
- [ ] **Windows** — Codex's automatic Stop hook no longer times out at 45 s now
      that the template says 360 (`72d2ba7`); a manual run took 112 s, exit 0.
- [ ] **Arch** — run `arch/bootstrap.sh` (and once with `--dry-run`) and check
      the `lib/rust-analyzer.sh` step adds the component to pacman's rustup, so
      `rust-analyzer --version` answers. Verified on macOS 2026-11-02: present,
      no-toolchain (warns, downloads nothing) and no-rustup branches.
- [ ] **Arch** — `arch/packages.sh` now installs `cargo-nextest` (extra) and
      `cargo-mutants` (AUR); check both answer `--version` after a bootstrap.
- [ ] **macOS** — `brew bundle` installs `staticcheck` and `homebrew/bootstrap.sh`
      builds `gremlins` v0.6.0 into `~/.local/bin` (`lib/go-tools.sh`); check
      `staticcheck -version` and `gremlins --version` in a new terminal, then run
      the go skill's mutation step (`gremlins unleash --diff <start>` with
      `-count=1` appended to `GOFLAGS`) on a changed module. On Linux 2026-11-07 the install, the skip
      when present, the `--dry-run` line and the skill's commands all ran.
- [ ] **Windows** — the go skill's tools are not installed there: no
      `staticcheck` or `gremlins` step in `windows/bootstrap.ps1`. Add one
      (as `install-rust-tools.ps1` does for Rust) or note the skill's steps that
      skip there.
- [ ] **macOS** — the hooks no longer run any type checker
      (tsc, go vet and cargo were removed; `detect_checker` is now
      `detect_formatter`, setting only `FMT_CMD`). Run
      `node --test ai/lib/stop-hooks.test.mjs ai/lib/raw-tool-input-hooks.test.mjs`
      (all passed on Linux 2026-11-07 and Windows 2026-12-26).
- [ ] **Windows** — run `windows/bootstrap.ps1` (or
      `windows/scripts/install-rust-tools.ps1` alone) under Windows PowerShell
      5.1 and under 7, then check `rust-analyzer --version`, `cargo nextest
      --version` (0.9.150) and `cargo mutants --version` (27.1.0) in a new
      terminal, and that a second run reports both tools present. Verified on
      macOS 2026-11-02 with pwsh 7.6.9: both scripts parse; under
      `$ErrorActionPreference = 'Stop'` as bootstrap sets it, the installer's
      download, SHA-256 check (a wrong pin refuses the install), extract, a
      failed copy (warns, the script runs to its end) and the present-skip on a
      rerun.
      Not run: the version probe, Add-UserPath, and Windows PowerShell 5.1 —
      run it through bootstrap.ps1 under 5.1 in particular, since 5.1 turns a
      native command's stderr into errors under Stop and the guards around
      `rustup` and the version probe were checked only by reading.
- [ ] **Any machine whose git is translated** — open a Claude session outside git
      and check pm-band hides its band rather than showing an error; pm-band passes
      `LC_ALL=C` to `resolve-session` for that.
- [ ] **Windows (Git Bash) and Omarchy** — `winget install jdx.mise` (the id exists in winget-pkgs; an install was not run), on Omarchy confirm `mise` is present without arch/packages.sh installing it, then `vendor.sh sync statechart` and run `~/.claude/skills/statechart/scripts/statechart` on a small TLA+ spec: first use installs Temurin 25 and `tla2tools.jar` through mise and TLC reports `Eclipse Adoptium 25`. Passed on macOS and on Linux RHEL 9 x86_64 2026-11-24 with mise 2026.11.13 (Temurin 25.0.5.1).
