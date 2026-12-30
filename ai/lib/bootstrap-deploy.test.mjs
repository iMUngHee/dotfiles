import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const repo = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

// Every fixture root this file creates, removed once all tests have run.
const tempDirs = [];
after(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function fixture(tool) {
  const home = await mkdtemp(join(tmpdir(), "bootstrap-deploy-"));
  tempDirs.push(home);
  const root = join(home, ".config");
  execFileSync("git", ["clone", "--quiet", "--no-checkout", repo, root]);
  const skillHome = join(home, tool === "codex" ? ".agents" : ".claude");
  const put = async (path, text) => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  };
  for (const path of ["bin/systemctl", "notifier/linux/build.sh", "notifier/macos/build.sh"]) {
    await put(path, path === "bin/systemctl" ? "#!/bin/bash\nexit 1\n" : "#!/bin/bash\nexit 0\n");
    await chmod(join(root, path), 0o755);
  }
  await put("ai/AGENTS.manifest", "PERSONAL.md\n");
  await put("ai/PERSONAL.md", "Fixture instructions\n");
  await put("ai/skills/demo/SKILL.md", "---\nname: demo\n---\nCurrent skill\n");
  await mkdir(join(root, tool, "scripts"), { recursive: true });
  await copyFile(join(repo, tool, "scripts", "bootstrap.sh"), join(root, tool, "scripts", "bootstrap.sh"));
  if (tool === "codex") {
    await copyFile(join(repo, "codex", "config.toml.template"), join(root, "codex", "config.toml.template"));
    await put("../.codex/config.toml", 'model = "local-choice"\nmodel_reasoning_effort = "high"\n[experimental_network.unix_sockets]\n"/tmp/old.sock" = "allow"\n[mcp_servers.local_fixture]\ncommand = "fixture-server"\n');
  } else {
    await put("claude/CLAUDE.md", "Fixture\n");
    await put("claude/settings.json", '{"permissions":{"allow":[],"deny":[]},"env":{"CLAUDE_CODE_PLUGIN_DIRS":""}}\n');
    // Keep the real Claude CLI out of this fixture's MCP registration step.
    await put("bin/claude", "#!/bin/bash\nexit 0\n");
    await chmod(join(root, "bin", "claude"), 0o755);
  }
  await mkdir(join(skillHome, "skills", "demo"), { recursive: true });
  await writeFile(join(skillHome, "skills", "demo", "SKILL.md"), "User changes in old copy\n");
  await mkdir(join(skillHome, "skills", "demo.stale.123"));
  await writeFile(join(skillHome, "skills", "demo.stale.123", "SKILL.md"), "Earlier backup\n");
  await mkdir(join(skillHome, "skills", "removed.stale.456"));
  await writeFile(join(skillHome, "skills", "removed.stale.456", "SKILL.md"), "Removed skill backup\n");
  await mkdir(join(skillHome, "skills", "user-added"));
  await writeFile(join(skillHome, "skills", "user-added", "SKILL.md"), "Keep user skill\n");
  const invoke = (prelude = "", extraEnv = {}) => {
    // Direct bootstrap calls must create native symlinks without a Windows wrapper.
    return spawnSync("bash", ["-c", `${prelude}\nexec bash "$1"`, "_", join(root, tool, "scripts", "bootstrap.sh")], {
      encoding: "utf8", cwd: root,
      env: { ...process.env, HOME: home, CODEX_DISABLE_SYSTEM_SKILLS: "0", MSYS: "", PATH: `${join(root, "bin")}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}`,
        CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude"),
        XDG_CONFIG_HOME: root, XDG_DATA_HOME: join(home, ".local/share"),
        XDG_STATE_HOME: join(home, ".local/state"), XDG_CACHE_HOME: join(home, ".cache"), ...extraEnv },
    });
  };
  const run = (...args) => {
    const result = invoke(...args);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result;
  };
  return { root, home, skillHome, run, invoke, put };
}

for (const tool of ["codex", "claude"]) {
  test(`${tool} deploy archives skill copies outside discovery and stays idempotent`, async () => {
    const f = await fixture(tool);
    f.run();
    assert.ok((await lstat(join(f.skillHome, "skills", "demo"))).isSymbolicLink(), "managed skill is a real symlink");
    assert.deepEqual((await readdir(join(f.skillHome, "skills"))).sort(), ["demo", "user-added"]);
    assert.match(await readFile(join(f.skillHome, "skills", "demo", "SKILL.md"), "utf8"), /Current skill/);
    assert.equal(await readFile(join(f.skillHome, "skills", "user-added", "SKILL.md"), "utf8"), "Keep user skill\n");
    const backups = join(f.skillHome, "skill-backups");
    const saved = await readdir(backups, { recursive: true });
    const contents = await Promise.all(saved.filter((p) => p.endsWith("SKILL.md")).map((p) => readFile(join(backups, p), "utf8")));
    assert.deepEqual(contents.sort(), ["Earlier backup\n", "Removed skill backup\n", "User changes in old copy\n"]);
    f.run();
    assert.deepEqual((await readdir(backups, { recursive: true })).sort(), saved.sort());
    assert.deepEqual((await readdir(join(f.skillHome, "skills"))).sort(), ["demo", "user-added"]);
  });

  test(`${tool} redeploy preserves live link identity and prunes only retired repo skills`, async (t) => {
    const f = await fixture(tool);
    f.run();
    const skills = join(f.skillHome, "skills");
    await mkdir(join(f.root, tool, "skills", "demo"), { recursive: true });
    await writeFile(join(f.root, tool, "skills", "demo", "SKILL.md"), "Native overlay\n");
    await mkdir(join(f.root, "ai", "skills", "private", "demo"), { recursive: true });
    await writeFile(join(f.root, "ai", "skills", "private", "demo", "SKILL.md"), "Private overlay\n");
    f.run();
    const link = join(skills, "demo");
    // Older bootstraps stored the trailing slash from their directory glob.
    await unlink(link);
    await symlink(join(f.root, tool, "skills", "demo") + "/", link, "dir");
    const before = await lstat(link, { bigint: true });
    await symlink(join(f.root, "ai", "skills", "retired"), join(skills, "retired"), "dir");
    const outside = await mkdtemp(join(tmpdir(), "external-skill-"));
    t.after(() => rm(outside, { recursive: true, force: true }));
    await writeFile(join(outside, "SKILL.md"), "External skill\n");
    await symlink(outside, join(skills, "external"), "dir");
    await symlink(join(f.root, "ai", "skills", "demo"), join(skills, "my-alias"), "dir");

    f.run();

    const after = await lstat(link, { bigint: true });
    assert.deepEqual([after.ino, after.mtimeNs], [before.ino, before.mtimeNs], "an unchanged winning overlay must never be unlinked or replaced");
    assert.equal(await readFile(join(link, "SKILL.md"), "utf8"), "Native overlay\n");
    assert.equal(await readFile(join(skills, "external", "SKILL.md"), "utf8"), "External skill\n");
    await assert.rejects(lstat(join(skills, "retired")), { code: "ENOENT" });
    assert.match(await readFile(join(skills, "my-alias", "SKILL.md"), "utf8"), /Current skill/);
  });

  for (const mode of ["native", "bsd-fallback", "failure"]) {
    test(`${tool} replaces a readable live skill (${mode})`, {
      skip: mode === "bsd-fallback" && process.platform !== "linux" && "BSD option fallback is emulated using Linux mv; native platforms run the native case",
    }, async () => {
      const f = await fixture(tool);
      f.run();
      const link = join(f.skillHome, "skills", "demo");
      const old = join(f.root, "ai", "skills", "old-demo");
      await mkdir(old);
      await writeFile(join(old, "SKILL.md"), "Previous target\n");
      await unlink(link);
      await symlink(old, link, "dir");
      // Exported shell functions also work when a Git for Windows launcher
      // prepends its own tool directories ahead of PATH.
      const result = f.run(`
mv() {
    local last arg
    for arg in "$@"; do last="$arg"; done
    if [[ "$last" == */skills/demo ]]; then
        [[ -r "$last/SKILL.md" ]] || return 71
        printf 'Replacing a readable live skill\\n'
        ${mode === "failure" ? "return 72" : ""}
        ${mode === "bsd-fallback" ? `
        # Simulate BSD rejecting -T, then translate its -h for the Linux host.
        [[ "$1" != -Tf ]] || return 1
        [[ "$1" == -fh ]] || return 73
        shift
        command mv -Tf "$@"
        return $?
        ` : ""}
    fi
    command mv "$@"
}
export -f mv
`);
      assert.match(result.stdout, /Replacing a readable live skill/, "replacement must use rename while the destination still exists");
      assert.equal(await readFile(join(link, "SKILL.md"), "utf8"), mode === "failure" ? "Previous target\n" : await readFile(join(f.root, "ai", "skills", "demo", "SKILL.md"), "utf8"));
      if (mode === "failure") assert.match(result.stderr, /warn: cannot link/);
    });
  }
}

test("Codex expands manifest sources and leaves private notes on disk", async (t) => {
  const f = await fixture("codex");
  t.after(() => rm(f.root, { recursive: true, force: true }));
  const memory = join(f.root, "ai", "memory", "private");
  await mkdir(memory, { recursive: true });
  await writeFile(join(f.root, "ai", "shared.md"), "---\nname: Local rule\n---\nShared rule for {{TOOL_NAME}} at {{TOOL_HOME}}\n");
  await writeFile(join(memory, "unlisted.md"), "Unlisted private rule");
  await writeFile(join(memory, "listed.md"), "Listed private rule\n");
  await writeFile(join(memory, "notes.txt"), "Not an instruction\n");
  await mkdir(join(memory, "directory.md"));
  await writeFile(join(f.root, "ai", "AGENTS.manifest"), "PERSONAL.md\nshared.md\nmemory/private/listed.md\n");
  await writeFile(join(f.root, "codex", "DEVGUARD.md"), "Native addendum\n");
  const deployed = f.run('printf "fixture_home=%s\\n" "$HOME"');
  const agents = await readFile(join(f.home, ".codex", "AGENTS.md"), "utf8");
  // Windows: Git Bash expands HOME to its POSIX spelling, including /tmp aliases.
  const shellHome = deployed.stdout.match(/^fixture_home=(.*)$/m)?.[1].trim();
  assert.ok(shellHome, deployed.stdout);
  assert.ok(agents.includes(`Shared rule for Codex CLI at ${shellHome}/.codex`));
  assert.doesNotMatch(agents, /Listed private rule|Unlisted private rule|memory\/private\//);
  assert.equal(await readFile(join(memory, "unlisted.md"), "utf8"), "Unlisted private rule");
  assert.doesNotMatch(agents, /name: Local rule|Not an instruction|directory\.md|\{\{TOOL_/);
  assert.match(agents, /Fixture instructions/);
  assert.ok(agents.indexOf("Fixture instructions") < agents.indexOf("Shared rule for"));
  assert.ok(agents.indexOf("Shared rule for") < agents.indexOf("Native addendum"));
  f.run();
  assert.equal(await readFile(join(f.home, ".codex", "AGENTS.md"), "utf8"), agents);
  await rm(memory, { recursive: true });
  await writeFile(join(f.root, "ai", "AGENTS.manifest"), "PERSONAL.md\n");
  f.run();
  assert.doesNotMatch(await readFile(join(f.home, ".codex", "AGENTS.md"), "utf8"), /Shared rule for|memory\/private\/|Listed private rule/);
});

test("Codex deploy removes retired network config while preserving local MCP servers", async () => {
  const f = await fixture("codex");
  for (let i = 0; i < 2; i++) {
    f.run();
    const config = await readFile(join(f.home, ".codex", "config.toml"), "utf8");
    assert.doesNotMatch(config, /experimental_network/);
    assert.match(config, /\[mcp_servers.local_fixture\]/);
    assert.match(config, /command = "fixture-server"/);
    assert.match(config, /^model = "local-choice"$/m);
    assert.match(config, /^model_reasoning_effort = "high"$/m);
  }
});

test("Claude first install tolerates Windows path conversion in jq string arguments", async () => {
  const f = await fixture("claude");
  f.run(`
    jq() {
      local args=()
      while [ "$#" -gt 0 ]; do
        if [ "$1" = --arg ] && [ "$3" = /dev/null ]; then
          args+=("$1" "$2" nul)
          shift 3
        else
          args+=("$1")
          shift
        fi
      done
      # Under set -e, bash 3.2 exits when a program run by "command" fails.
      "$(type -P jq)" "\${args[@]}"
    }
    export -f jq
  `);
  const settings = JSON.parse(await readFile(join(f.home, ".claude/settings.json"), "utf8"));
  assert.deepEqual(settings.permissions, { allow: [], deny: [] });
});

for (const recorded of [true, false]) {
  test(`Claude replaces changed hook matchers ${recorded ? "with" : "without"} a legacy hook record`, async () => {
    const f = await fixture("claude");
    const old = {
      PreToolUse: [{ matcher: "Bash|Edit|Write|MultiEdit", hooks: [{
        type: "command", command: "$HOME/.claude/hooks/protect-files.sh", timeout: 5, statusMessage: "Checking file safety...",
      }] }],
      PostToolUse: [{ matcher: "Edit|Write|MultiEdit", hooks: [{
        type: "command", command: "$HOME/.claude/hooks/post-edit-pipeline.sh", timeout: 60, statusMessage: "Formatting & checking...",
      }] }],
    };
    if (recorded) old.Notification = [{ matcher: "", hooks: [{
      type: "command", command: "$HOME/.claude/hooks/notify.sh approval", timeout: 10,
    }] }];
    const current = structuredClone(old);
    for (const [group] of Object.values(current)) group.matcher = group.matcher.replace("|MultiEdit", "");
    if (recorded) current.Notification[0].matcher = "permission_prompt";
    const local = { type: "command", command: "user check" };
    const extra = [{ matcher: "", hooks: [local] }];
    const record = { allow: [], deny: [] };
    if (recorded) record.hooks = { ...old, SubagentStop: extra };
    await f.put("../.claude/.settings-repo-managed.json", JSON.stringify(record));
    old.PreToolUse[0].hooks.push(local);
    await f.put("../.claude/settings.json", JSON.stringify({ hooks: { ...old, SubagentStop: extra } }));
    await f.put("claude/settings.json", JSON.stringify({ hooks: current }));
    for (let i = 0; i < 2; i++) {
      f.run();
      const { hooks } = JSON.parse(await readFile(join(f.home, ".claude/settings.json"), "utf8"));
      assert.deepEqual(hooks, {
        ...current,
        PreToolUse: [...current.PreToolUse, { matcher: "Bash|Edit|Write|MultiEdit", hooks: [local] }],
        SubagentStop: extra,
      });
    }
  });
}

test("a status message change keeps one managed command and its local neighbour", async () => {
  const f = await fixture("claude");
  const file = join(f.home, ".claude/settings.json");
  const command = { type: "command", command: "managed", statusMessage: "before" };
  const user = { type: "command", command: "local" };
  const current = { ...command, statusMessage: "after" };
  const hooks = (...actions) => ({ SessionStart: [{ matcher: "", hooks: actions }] });
  await f.put("../.claude/.settings-repo-managed.json", JSON.stringify({ allow: [], deny: [], hooks: hooks(command) }));
  await f.put("../.claude/settings.json", JSON.stringify({ hooks: hooks(command, user) }));
  await f.put("claude/settings.json", JSON.stringify({ hooks: hooks(current) }));
  f.run();
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(saved.hooks.SessionStart.flatMap(group => group.hooks), [current, user]);
});

test("first Codex config is byte stable on the next deploy", async () => {
  const f = await fixture("codex");
  const file = join(f.home, ".codex/config.toml");
  await unlink(file);
  f.run();
  const first = await readFile(file, "utf8");
  f.run();
  assert.equal(await readFile(file, "utf8"), first);
});

test("Codex deploy prepares an opt-in socket profile with this machine's UID", async () => {
  const f = await fixture("codex");
  f.run();
  const config = await readFile(join(f.home, ".codex", "config.toml"), "utf8");
  const uid = spawnSync("bash", ["-c", "id -u"], { encoding: "utf8" });
  assert.equal(uid.status, 0, uid.stderr);
  assert.match(config, /\[permissions.workspace-local-sockets\]/);
  assert.match(config, /extends = ":workspace"/);
  assert.match(config, /"\/tmp\/agent-notifier.sock" = "allow"/);
  assert.ok(config.includes(`"/private/tmp/tmux-${uid.stdout.trim()}/default" = "allow"`));
  assert.ok(config.includes(`"/tmp/tmux-${uid.stdout.trim()}/default" = "allow"`));
  assert.doesNotMatch(config, /__UID__/);
  assert.doesNotMatch(config, /^default_permissions\s*=/m);
  assert.match(config, /^sandbox_mode = "danger-full-access"$/m);
});

// sync-back reads this record to tell an env key the repo added but has not
// deployed yet from one that was deployed and then removed, so it has to list
// the repo's env keys alongside allow/deny/ask.
test("claude deploy records the repo's env keys in the settings manifest", async () => {
  const f = await fixture("claude");
  f.run();
  const record = JSON.parse(await readFile(join(f.home, ".claude", ".settings-repo-managed.json"), "utf8"));
  assert.deepEqual(record.env, ["CLAUDE_CODE_PLUGIN_DIRS"]);
  assert.deepEqual(record.allow, []);
  assert.deepEqual(record.deny, []);
});

test("Codex publishes private instructions and config even with a permissive umask", {
  skip: process.platform === "win32",
}, async () => {
  const f = await fixture("codex");
  for (const name of ["AGENTS.md", "config.toml"]) {
    await f.put("../.codex/" + name + ".tmp", "not ours");
  }
  for (let i = 0; i < 2; i++) {
    f.run("umask 022");
    for (const name of ["AGENTS.md", "config.toml"]) {
      const path = join(f.home, ".codex", name);
      assert.equal((await lstat(path)).mode & 0o777, 0o600);
      assert.equal(await readFile(path + ".tmp", "utf8"), "not ours");
    }
  }
});

test("Codex preserves body rules after optional leading CRLF frontmatter", async () => {
  const f = await fixture("codex");
  await f.put("ai/PERSONAL.md", "---\r\nname: hidden\r\n---\r\nfirst\r\n---\r\nlast\r\n");
  await f.put("codex/DEVGUARD.md", "before\n---\nkeep\n---\nafter\n");
  f.run();
  const agents = await readFile(join(f.home, ".codex/AGENTS.md"), "utf8");
  assert.doesNotMatch(agents, /hidden/);
  assert.match(agents, /first\r?\n---\r?\nlast/);
  assert.match(agents, /before\r?\n---\r?\nkeep\r?\n---\r?\nafter/);
});

test("Codex rejects an unterminated header without publishing partial text", async () => {
  const f = await fixture("codex");
  await f.put("../.codex/AGENTS.md", "prior");
  await f.put("ai/PERSONAL.md", "---\nname: incomplete\n");
  const result = f.invoke();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /PERSONAL\.md/);
  assert.equal(await readFile(join(f.home, ".codex/AGENTS.md"), "utf8"), "prior");
});

test("Codex processes the final manifest entry without a newline", async () => {
  const f = await fixture("codex");
  await f.put("ai/AGENTS.manifest", "# optional\r\nmemory/private/absent.md\r\nPERSONAL.md");
  f.run();
  assert.match(await readFile(join(f.home, ".codex/AGENTS.md"), "utf8"), /Fixture instructions/);
});

test("Codex keeps existing instructions on missing manifest sources", async () => {
  const f = await fixture("codex");
  await f.put("../.codex/AGENTS.md", "prior");
  await f.put("ai/AGENTS.manifest", "missing.md\nPERSONAL.md");
  const result = f.invoke();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /missing\.md/);
  assert.equal(await readFile(join(f.home, ".codex/AGENTS.md"), "utf8"), "prior");
  assert.deepEqual((await readdir(join(f.home, ".codex"))).sort(), ["AGENTS.md", "config.toml"]);
});

for (const binary of ["pager", "gaebu"]) {
  test(`Codex manages ${binary} by availability without replacing a URL transport`, async () => {
    const f = await fixture("codex");
    const file = join(f.home, ".codex/config.toml");
    const mock = `
      command() {
        if [ "$1" = -v ]; then
          case "$2" in
            ${binary}) return 0 ;;
            pager|gaebu) return 1 ;;
          esac
        fi
        builtin command "$@"
      }
      export -f command
    `;
    await writeFile(file, '[mcp_servers.pager]\ncommand = "pager"\n[mcp_servers.gaebu]\ncommand = "gaebu"\n');
    f.run(mock);
    const other = binary === "pager" ? "gaebu" : "pager";
    const merged = await readFile(file, "utf8");
    assert.ok(merged.includes("[mcp_servers." + binary + "]"));
    assert.ok(!merged.includes("[mcp_servers." + other + "]"));
    const prior = `[mcp_servers.${binary}]\nurl = "https://fixture.invalid"\n`;
    await writeFile(file, prior);
    const failure = f.invoke(mock);
    assert.notEqual(failure.status, 0);
    assert.match(failure.stderr, /transport/);
    assert.equal(await readFile(file, "utf8"), prior);
  });
}

test("Codex skips pruning and continues when the system skill marker refresh fails", async () => {
  const f = await fixture("codex");
  const system = join(f.home, ".codex/skills/.system");
  const marker = join(system, ".codex-system-skills.marker");
  const skill = join(system, "bundled");
  await mkdir(skill, { recursive: true });
  await writeFile(marker, "stale");
  const optOut = { CODEX_DISABLE_SYSTEM_SKILLS: "1" };
  const failure = f.run("codex() { return 2; }; export -f codex", optOut);
  assert.match(failure.stderr, /warn:.*marker/);
  assert.doesNotMatch(failure.stdout, /skills disabled/);
  assert.match(failure.stdout, /codex bootstrap done/);
  assert.equal(await readFile(marker, "utf8"), "stale");
  assert.ok((await lstat(skill)).isDirectory());
  f.run(`
    codex() {
      [ "$1 $2" = "debug prompt-input" ] || return 3
      printf current > "$HOME/.codex/skills/.system/.codex-system-skills.marker"
    }
    export -f codex
  `, optOut);
  assert.equal(await readFile(marker, "utf8"), "current");
  assert.deepEqual(await readdir(system), [".codex-system-skills.marker"]);
});

test("Claude retires only its own commands and DEVGUARD links", async () => {
  const f = await fixture("claude");
  for (const [name, kind] of [["commands", "dir"], ["DEVGUARD.md", "file"]]) {
    const link = join(f.home, ".claude", name);
    await symlink(join(f.root, "claude", name), link, kind);
    f.run();
    await assert.rejects(lstat(link), { code: "ENOENT" });
    await symlink(join(f.home, "external", name), link, kind);
    f.run();
    assert.ok((await lstat(link)).isSymbolicLink());
  }
  await assert.rejects(lstat(join(f.home, ".claude/scripts")), { code: "ENOENT" });
});

test("Windows expands plugin separators once and keeps drive letters", async () => {
  const f = await fixture("claude");
  await f.put("claude/settings.json", JSON.stringify({
    env: { CLAUDE_CODE_PLUGIN_DIRS: "C:/mods/a__PATH_LIST_SEP__D:/mods/b" },
  }));
  f.run('uname() { echo MINGW64_NT; }; export -f uname');
  const settings = JSON.parse(await readFile(join(f.home, ".claude/settings.json"), "utf8"));
  assert.equal(settings.env.CLAUDE_CODE_PLUGIN_DIRS, "C:/mods/a;D:/mods/b");
});

test("Claude retains local settings when managed entries disappear, including shared hook events", async () => {
  const f = await fixture("claude");
  const file = join(f.home, ".claude/settings.json");
  const old = { type: "command", command: "old" };
  const mine = { type: "command", command: "mine" };
  const current = { type: "command", command: "new" };
  await f.put("claude/settings.json", JSON.stringify({
    env: { OLD: "1" }, enabledPlugins: { retired: true }, obsolete: true,
    hooks: { SessionStart: [{ matcher: "", hooks: [old] }] },
    permissions: { allow: ["old"], deny: [] },
  }));
  f.run();
  const local = JSON.parse(await readFile(file, "utf8"));
  local.hooks.SessionStart[0].hooks.push(mine);
  local.enabledPlugins.user = true;
  local.env.OWN = "local";
  local.permissions.allow.push("mine");
  await writeFile(file, JSON.stringify(local));
  await f.put("claude/settings.json", JSON.stringify({
    hooks: { SessionStart: [{ matcher: "", hooks: [current] }] },
    permissions: { allow: ["new"], deny: [] },
  }));
  f.run();
  const result = await readFile(file, "utf8");
  assert.deepEqual(JSON.parse(result), {
    env: { OWN: "local" }, enabledPlugins: { user: true },
    permissions: { allow: ["mine", "new"], deny: [] },
    hooks: { SessionStart: [{ matcher: "", hooks: [current] }, { matcher: "", hooks: [mine] }] },
  });
  f.run();
  assert.equal(await readFile(file, "utf8"), result);
});

test("Claude migrates only known retired defaults without a prior repo snapshot", async () => {
  const f = await fixture("claude");
  const file = join(f.home, ".claude/settings.json");
  const userHook = { matcher: "compact", hooks: [{ type: "command", command: "custom" }] };
  const old = { matcher: "compact", hooks: [{ type: "command", command: "$HOME/.claude/hooks/compact-restore.sh" }] };
  await f.put("../.claude/settings.json", JSON.stringify({
    alwaysThinkingEnabled: true, sandbox: { enabled: true, failIfUnavailable: true },
    env: { CLAUDE_CODE_HARBOR_KITE: "1", CUSTOM: "mine" },
    enabledPlugins: { "clangd-lsp@claude-plugins-official": true, other: true },
    hooks: { SessionStart: [old, userHook] },
  }));
  f.run();
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.equal(saved.alwaysThinkingEnabled, undefined);
  assert.deepEqual(saved.sandbox, { enabled: true });
  assert.deepEqual(saved.env, { CUSTOM: "mine", CLAUDE_CODE_PLUGIN_DIRS: "" });
  assert.deepEqual(saved.enabledPlugins, { other: true });
  assert.deepEqual(saved.hooks.SessionStart, [userHook]);
});

test("Claude rejects malformed settings without advancing the record", async () => {
  const f = await fixture("claude");
  f.run();
  const record = join(f.home, ".claude/.settings-repo-managed.json");
  const before = await readFile(record, "utf8");
  for (const broken of ["{", "", "[]"]) {
    await f.put("../.claude/settings.json", broken);
    const failure = f.invoke();
    assert.notEqual(failure.status, 0);
    assert.equal(await readFile(record, "utf8"), before);
    assert.equal(await readFile(join(f.home, ".claude/settings.json"), "utf8"), broken);
  }
});
