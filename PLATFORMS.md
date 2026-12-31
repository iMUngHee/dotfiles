# Platforms

This config deploys to macOS, Linux and Windows (Git Bash, plus PowerShell for
`windows/`). A change run on one of them is only reasoned about on the others.
This file is where that gap is written down: what to run on each machine, what
each platform does differently, and which checks are still owed. What a past run
showed is in the commit that recorded it.

## After a pull, on any machine

The post-merge hook (post-rewrite after a rebase pull) deploys, syncs the vendored
entries `vendor.sh check` reports as `update` or `missing`, and prints whether each
of the two worked (`INCOMPLETE` when an upstream did not answer). It builds
neither pager nor gaebu.

- `pm` and the Claude `/pm` panel run TypeScript directly with Node.js. Use Node.js
  22.18+ on the 22.x line or 24.3+ (CI uses 26). If Node reports an unknown `.ts`
  extension, check `node --version` and upgrade. Only development and tests need
  `npm ci` in `ai/skills/backlog`.
- pager and gaebu, which the hooks call bare, come from the package layer
  (`~/.config/bootstrap.sh`, `windows/bootstrap.ps1`). On a machine that predates that
  step, build them once and deploy again so their MCP servers are registered:

  ```bash
  bash -c '. ~/.config/lib/agent-clis.sh && ensure_pager && ensure_gaebu'   # macOS / Linux
  bash ~/.config/ai/scripts/bootstrap.sh
  ```

  On Windows run `pwsh -File ~/.config/windows/scripts/install-pager.ps1` and
  `install-gaebu.ps1` there, then the bootstrap line under Git Bash.

Then check:

```bash
bash ~/.config/ai/scripts/vendor.sh                      # every row ok / ok (pinned)
node --test ~/.config/ai/{lib/tests,scripts/tests,skills/project-bootstrap/tests,tests}/*.test.mjs                  # 0 fail; skips name their platform
(cd ~/.config/ai/skills/backlog && npm ci && npm test) # typecheck + suite
claude plugin test ~/.config/claude/mods/pm-band         # likewise pager-view and gaebu
```

`tsc -p claude/mods/<mod>` needs a TypeScript; `ai/skills/backlog/node_modules/.bin/tsc`
works when none is installed.

When a pull changes Codex hook definitions (matchers included), open the Codex TUI on
**each machine** and review them in `/hooks`. Trust is local, bootstrap does not grant it,
and an untrusted hook is skipped in silence. `codex/README.md` says how to check.

### The 2027 cleanup, once per machine

- Codex hooks changed, so review their trust as above. Reopen running Claude Code and
  Codex sessions: they keep the settings they started with.
- Claude Code must be 2.1.345 or later by 2027-02-16, when auto mode stops working on
  older versions. Below 2.1.248 the built-in messages between sessions need a flag that
  `claude/settings.json` no longer sets.
- `ai/skills/pm-context/` is gone and `ai/skills/pm-roadmap/` is now `ai/skills/backlog/`.
  Delete what Git leaves in the two old folders (`node_modules`) and reopen the sessions
  that were running.
- The pm engine no longer reads a backlog in the form it had before June 2026
  (`.agents/ROADMAP.md`, `.agents/inbox.md`) and says so. To convert such a repository,
  check out `0492ba4` of this config elsewhere and run its `pm-roadmap.ts migrate`, which
  only previews, then `migrate --apply`.
- The scripts that loaded MCP secrets from the OS store are gone. If an MCP server in
  `~/.codex/config.toml` runs through one, change its `command` first.

### Gaebu and pager versions

The copied Gaebu mod and the body of `ai/skills/gaebu-rules/SKILL.md` (Gaebu's
`rules/gaebu.md`) come from Gaebu 0.14.1 (the mod from `v0.14.1`, the
rules from `f38e5eb`); `ai/rules/gaebu.md` says when to load that skill and holds the two rules that apply before it loads. They need gaebu
0.14.0 (it takes a stop, a release and an answer from Discord) and pager 0.14.1 (its poke
names the person who sent mail with `--human`). Upgrade pager first, then gaebu:

- Windows: `pwsh -File ~/.config/windows/scripts/install-pager.ps1 -Force`, then
  `install-gaebu.ps1 -Force`.
- macOS and Linux: `make reinstall` in a pager checkout (or
  `GOBIN=~/.local/bin go install github.com/iMUngHee/pager/cmd/pager@latest`), then
  `cargo install --git https://github.com/iMUngHee/gaebu --locked --force --root ~/.local gaebu`.

An upgrade can migrate its database in a way older binaries cannot read; gaebu keeps the
original as `state.v<N>.json`. Replacing a binary does not replace the `pager mcp` and
`gaebu mcp` processes already running: restart the sessions that host them. Closing a
Codex desktop window is not enough, since the shared app-server keeps them.

### Git identity

`ai/scripts/bootstrap.sh` points the global git config's includes for
`github.com/iMUngHee` remotes (https, scp-style and ssh://) at the tracked
`git/config-personal`, whatever the machine's own `[user]` says. A `~/.gitconfig-personal`
an earlier include named is then unused and can be deleted. Check with
`git var GIT_AUTHOR_IDENT` inside any iMUngHee clone.

## macOS

- `/bin/bash` is 3.2 and the coreutils are BSD.
- Some tests run only here and on Linux. They are skipped on Windows with the
  reason in the skip message (e.g. a backslash inside a filename in
  `ai/tests/raw-tool-input-hooks.test.mjs`).
- The Codex `workspace-local-sockets` permission profile (`codex/config.toml.template`)
  exists for the notifier socket and the tmux socket. It is opt-in:
  `codex -c 'default_permissions="workspace-local-sockets"'`. On Codex 0.163.0
  it does not work yet: the profile starts as workspace-write, but all three
  socket paths return EPERM because its allowlist never reaches Seatbelt
  (openai/codex#25416; the template comment has the details).

## Linux

- GNU coreutils, but scripts must still run on macOS.
- The same Unix-only tests as macOS run here. Run the suite as a normal user:
  `vendor.test.mjs` skips its unreadable-manifest test under root, where mode
  000 does not stop a read.
- The default line box depends on the installed font, so a browser fixture that must not
  overflow sets its own `line-height`.

## Windows

- **Developer Mode** must be on for an unelevated deploy (see
  `windows/README.md`). The bootstraps and `vendor.sh` set
  `MSYS=winsymlinks:nativestrict`, so without it a skill link fails loudly
  instead of silently becoming a copy.
- Run the suites from Git Bash. They are also meant to pass from a plain
  PowerShell; `ai/scripts/tests/vendor.test.mjs` is the one checked that way, with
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
  - npm runs package scripts in `cmd.exe`. Use `node --test tests/*.test.ts`
    to run the test files without a shell loop.
  - A native Node cannot spawn `/usr/bin/bash`: convert an executable Git Bash found
    with `cygpath -m`. The shell's `$$` and `$!` are not Windows process ids, so signal
    them with MSYS `kill`.
  - Windows PowerShell 5.1 turns a native command's stderr into errors, which stop a
    script under `$ErrorActionPreference = 'Stop'`; `windows/lib/common.ps1` has
    `ConvertTo-StderrText` for it.
- `/tmp` in a hook is Git Bash's mount of the user's temp directory; a native
  program such as Node reads it as `C:\tmp`. Convert with `cygpath -m /tmp`.
- Older deploys left copied skills; bootstrap moves them to
  `~/.claude/skill-backups/` and `~/.agents/skill-backups/`. Delete those once
  they hold nothing you need.

## Pending checks

Checks a change still owes on a platform it was not run on. Add one when you
cannot run something; remove it in the commit that records the result.

### macOS and Windows: the 2027 cleanup

Everything here passed on Linux on 2026-12-30.

- [ ] `node --test ~/.config/ai/{lib/tests,scripts/tests,skills/project-bootstrap/tests,tests}/*.test.mjs ~/.config/codex/hooks/*.test.mjs
      ~/.config/codex/scripts/*.test.mjs`, from Git Bash on Windows. On macOS this is also
      the first run of `repo-suites` and `git-hooks` with bash 3.2 and BSD `find`, of the
      project-bootstrap files, of the BSD `mv -h` fallback for skill links, of the BSD awk
      and grep paths in `shell-env`, and of `stage-plan` reading a piped plan. On both it is
      the first run of the longer `sed -E` script in `protect-files.sh`.
- [ ] On macOS and Windows, redeploy both tools in a temporary home. Check that custom
      skill aliases survive, retired links disappear and private notes stay out of AGENTS.md.
- [ ] `node --test ~/.config/ai/skills/design/commands.test.mjs`, which runs the commands
      written in the design and retro skills.
- [ ] One commit by an agent that touches a skill with a test: it prints `PASSED`, and
      `git worktree list` is the same afterwards.
- [ ] `(cd ~/.config/ai/skills/backlog && npm test)`, and the new launcher:
      `~/.config/ai/skills/backlog/pm list` in a repository with a backlog, from Git Bash
      on Windows.
- [ ] On Windows, a kickoff prompt with Korean text copied through `clip.exe` from Git Bash
      pastes without broken characters.
- [ ] The first deploy over an old home, then a second one: the retired hooks, LSP plugins
      and `~/.claude/commands` are gone, your own settings stay, and the second deploy
      changes nothing. On Windows also check the path separators in
      `CLAUDE_CODE_PLUGIN_DIRS`.
- [ ] Run `go test ./...` from `ai/tests/frontmatter` on macOS and Windows.
- [ ] `claude plugin test` for gaebu (39), pager-view (67) and pm-band (53), and `/clear`
      with all three loaded.
- [ ] `ask-codex`, `ask-claude` and the status line, each once. On Windows check that they
      find Git Bash, and how far Codex's read-only sandbox can read.
- [ ] `style-census.mjs` and `tiles.mjs` of product-craft through the deployed skill link,
      and that the browser skill stops on HTTP 403.
- [ ] The publish check: from an agent session,
      `GH_TOKEN=invalid gh issue comment 1 -R nobody/nothing -b x` is refused before it runs,
      and `git status` is not. The invalid token keeps it from posting where the hook is off.
      On Windows the answers sent from Discord have no test. Approve the hook in Codex
      `/hooks` first. On Linux both tools passed on 2026-12-31.
- [ ] Two supported REA versions with `vendor.sh sync rea@<version>`: both MCP
      registrations keep the same installed entrypoint.

### Browser skill

- [ ] **macOS / Windows** — run `node --test --test-concurrency=1 ai/skills/browser/tests/*.test.mjs`,
      and again with `BROWSER_TEST_HEADED=1` on a desktop. On Windows check that no console
      window appears and that `stop` ends the detached process of `scripts/approval.js`.
      Passed on Arch with Brave Origin 2026-12-30.
- [ ] **All** — attach by name to a running Whale, Chrome, Edge and standard Brave with a real
      profile and approved debugging: the profile is found, its tabs stay the person's, and
      a restart of the browser ends the session. On macOS also Brave Origin and Safari.
- [ ] **All** — leave a loopback attachment and a temporary browser idle for 15 minutes,
      resume both, then stop them.
- [ ] **Linux** — automatic headless operation on Debian and Ubuntu without a display, and
      access to a Snap Chromium profile.

### macOS

- [ ] One pull that touches `ghostty/config` or `aerospace/aerospace.toml`: the
      machine-local filter is `required`, so a failing smudge would stop the pull.
- [ ] `homebrew/bootstrap.sh`: the managed block in `~/.zshenv` sources `zsh/.zshenv`, and
      with no mise installed `zsh -c 'whence -p node'` still gives fnm's or Homebrew's node.
      `staticcheck -version` and `gremlins --version` answer in a new terminal; then run gremlins on a changed module.
- [ ] `command -v gaebu pager` in a new terminal finds both in `~/.local/bin`.
- [ ] Codex pager names: `/rename other`, send a prompt, and the name returns to
      `pager whoami`; once more with the CLI daemon stopped.
- [ ] Once a Codex release fixes openai/codex#25416, that the `workspace-local-sockets`
      profile reaches `/tmp/agent-notifier.sock` and the tmux socket.

### Linux

- [ ] **Arch** — `buu` ends its pager step in `<release before> → <release after>`.
- [ ] On a machine without pager and gaebu,
      `bash -c '. ~/.config/lib/agent-clis.sh && ensure_pager && ensure_gaebu'` builds both
      into `~/.local/bin`.

### Windows

- [ ] Delete the links and clones of three skills that are no longer vendored, if they were
      synced: `for s in correct create-formal-verification-skill maintain-formal-verification-skill; do rm -f ~/.claude/skills/$s ~/.agents/skills/$s; rm -rf "${AI_VENDOR_DIR:-$HOME/.local/share/ai-vendor}/$s"; done`
- [ ] With symlinks unavailable, open Claude Code and Codex in a project that
      `project-bootstrap` set up: both load the handwritten AGENTS.md / CLAUDE.md imports.
- [ ] Replace a skill link while another program reads it.
- [ ] `windows/bootstrap.ps1` under PowerShell 5.1 and 7: `cargo nextest` and
      `cargo mutants` answer `--version` in a new terminal, and a second run reports them
      present.
- [ ] Check Windows installation of `staticcheck` and `gremlins` separately.
- [ ] pager's cross-machine relay against a real peer.

### Any machine

- [ ] Open `/gaebu` in a live session: the pane itself has not been opened since the skill
      became `gaebu-rules`.
- [ ] After reviewing hook trust, edit a file in a live Codex session on Windows and on
      Linux, and see the formatter's feedback reach the model.
- [ ] **macOS / Linux** — a `/pager` room with unread mail opens with the `new` rule on top.
      **Windows / Linux** — a folded body takes at most eight rows, and `▾ N more lines`
      equals the rows unfolding adds. No kit test reaches either.
- [ ] With git in another language, a session outside git hides pm-band's band and shows no
      error.
- [ ] **macOS / Windows** — `nvim --headless -u NONE --cmd "set rtp^=nvim" -l nvim/tests/no_trace_spec.lua`
      passes: a token file leaves nothing in undo, swap, backup, ShaDa or the clipboard.
      Passed on Linux 2026-12-31.
- [ ] **macOS** — in Ghostty, Neovim opens a PNG as the picture and plays a GIF, `<leader>ti` in an
      SVG shows it beside the text, and a Markdown file shows its local pictures. Homebrew's
      ImageMagick reads SVG through `rsvg-convert`, unlike the one checked on Linux 2027-01-01.
- [ ] **Windows** — with the whole configuration, Neovim in Windows Terminal shows a picture in the
      preview of the file finder and plays a GIF beside a text. The viewer alone did both beside a
      text on Windows Server 2025 with Windows Terminal 1.25 on 2027-01-01.
- [ ] **Linux / Windows** — with elan installed, `lean.nvim` attaches `leanls` in a Lake
      project and reports an error for `theorem t : 1 = 2 := rfl`; where `mise.toml` pins
      `github:tlaplus/tlaplus`, `:TLC` finishes a model check.
- [ ] **Windows / Omarchy** — `~/.claude/skills/statechart/scripts/statechart` on a small TLA+
      spec installs Temurin and `tla2tools.jar` through mise and finishes.
