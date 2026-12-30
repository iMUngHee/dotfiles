import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { env as environment } from "node:process";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

// Every fixture root this file creates, removed once all tests have run.
const tempDirs = [];
after(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const repo = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), "backup home "));
  tempDirs.push(home);
  const root = join(home, ".config");
  execFileSync("git", ["clone", "--quiet", "--no-checkout", repo, root]);
  const bin = join(root, "bin");
  await mkdir(bin);
  await writeFile(join(bin, "systemctl"), "#!/bin/bash\nexit 1\n", { mode: 0o755 });
  const env = {
    ...environment, HOME: home, PATH: bin + delimiter + environment.PATH,
    XDG_CONFIG_HOME: root, XDG_DATA_HOME: join(home, ".local/share"),
    XDG_STATE_HOME: join(home, ".local/state"), XDG_CACHE_HOME: join(home, ".cache"),
  };
  await mkdir(join(root, "ai", "scripts"), { recursive: true });
  await copyFile(join(repo, "ai", "scripts", "bootstrap.sh"), join(root, "ai", "scripts", "bootstrap.sh"));
  // Stub deploy steps so the fixture never touches the real tool homes.
  // The notifier builds run only on their own platform (macOS with swiftc,
  // Linux with go), so a stub missing here fails on that platform alone.
  for (const file of [
    "claude/scripts/bootstrap.sh",
    "codex/scripts/bootstrap.sh",
    "ai/lib/verify-no-residual-tokens.sh",
    "notifier/macos/build.sh",
    "notifier/linux/build.sh",
  ]) {
    const target = join(root, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, "#!/bin/bash\nexit 0\n", { mode: 0o755 });
  }
  const run = (args, prelude = "") => {
    const result = spawnSync("bash", ["-c", `${prelude}\nexec bash "$@"`, "_",
      join(root, "ai/scripts/bootstrap.sh"), ...args], { cwd: root, env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  };
  return { home, root, env, run };
}

test("bootstrap backs up settings without transcripts, runtime locks and scratch directories", async () => {
  const { home, run } = await fixture();
  for (const tool of [".claude", ".codex"]) {
    const source = join(home, tool);
    await mkdir(source, { recursive: true });
    await writeFile(join(source, "settings.json"), "fixture settings\n");
    await writeFile(join(source, ".hidden-setting"), "fixture hidden setting\n");
    await writeFile(join(source, ".sqlite-maintenance.lock"), "runtime only\n");
    await writeFile(join(source, "session.lock"), "runtime only\n");
    for (const runtime of ["tmp", ".tmp", "thread-writer-locks", "project-metadata-locks"]) {
      await mkdir(join(source, runtime));
      await writeFile(join(source, runtime, "session.lock"), "runtime only\n");
    }
    for (const folder of ["projects", "sessions", "archived_sessions", "packages"]) {
      await mkdir(join(source, folder));
      await writeFile(join(source, folder, "session.jsonl"), "transcript\n");
    }
    await writeFile(join(source, "thread_history_1.sqlite-wal"), "transcript index\n");
  }
  run(["--no-cleanup-backups"], `
    stat() { if [ "$1" = -c ]; then printf 1; return 1; fi; printf 700; }
    export -f stat
  `);
  for (const tool of [".claude", ".codex"]) {
    const backup = (await readdir(home)).find((name) => name.startsWith(`${tool}.bak.`));
    assert.ok(backup, `${tool} backup created`);
    const saved = join(home, backup);
    if (process.platform !== "win32") assert.equal((await stat(saved)).mode & 0o7777, 0o700);
    assert.deepEqual((await readdir(saved)).sort(), [".hidden-setting", "settings.json"]);
    assert.equal(await readFile(join(saved, "settings.json"), "utf8"), "fixture settings\n");
    assert.equal(await readFile(join(saved, ".hidden-setting"), "utf8"), "fixture hidden setting\n");
    assert.equal(await readFile(join(home, tool, "projects", "session.jsonl"), "utf8"), "transcript\n");
  }
});

test("token verifier distinguishes no matches from tool failures", async () => {
  const root = await mkdtemp(join(tmpdir(), "tokens-"));
  tempDirs.push(root);
  const script = join(root, "ai/lib/verify-no-residual-tokens.sh");
  await mkdir(dirname(script), { recursive: true });
  await copyFile(join(repo, "ai/lib/verify-no-residual-tokens.sh"), script);
  await mkdir(join(root, ".codex"));
  const agents = join(root, ".codex/AGENTS.md");
  const source = join(root, "ai/rule.md");
  const verify = (prelude = "") => spawnSync("bash", ["-c",
    `export HOME="$PWD"\n${prelude}\nexec bash "$1"`, "_", script], { cwd: root, encoding: "utf8" });
  await writeFile(agents, "ok");
  await writeFile(source, "{{TOOL_NAME}}");
  assert.equal(verify().status, 0);
  await writeFile(agents, "{{TOOL_NAME}}");
  assert.match(verify().stdout, /FAIL: residual/);
  await writeFile(agents, "ok");
  await writeFile(source, "{{UNDEFINED}}");
  assert.match(verify().stdout, /FAIL: undefined/);
  await writeFile(source, "plain text");
  assert.equal(verify().status, 0);
  for (const command of ["grep", "sort"]) {
    const failure = verify(`${command}() { return 2; }; export -f ${command}`);
    assert.notEqual(failure.status, 0, failure.stdout);
    assert.doesNotMatch(failure.stdout, /OK:/);
    assert.match(failure.stderr, new RegExp(command));
  }
});

test("cleanup counts only real timestamped backups and preserves other paths", async () => {
  const { home, run } = await fixture();
  for (const prefix of [".codex.bak.", ".claude.bak."]) {
    const path = suffix => join(home, prefix + suffix);
    for (const suffix of ["1000000007", "1000000001", "1000000002", "1000000003", "1000000004", "personal", "123manual"]) {
      await mkdir(path(suffix));
      const time = ["1000000007", "personal", "123manual"].includes(suffix) ? 1 : Date.now() / 1000;
      await utimes(path(suffix), time, time);
    }
    await writeFile(path("1000000005"), "mine");
    await symlink(path("personal"), path("1000000006"), "junction");
  }
  run(["--no-backup"]);
  for (const prefix of [".codex.bak.", ".claude.bak."]) {
    const actual = (await readdir(home)).filter(name => name.startsWith(prefix)).sort();
    assert.deepEqual(actual, ["1000000002", "1000000003", "1000000004", "1000000005",
      "1000000006", "123manual", "personal"].map(suffix => prefix + suffix));
  }
});

test("linked worktree bootstrap refuses before touching HOME or shared Git settings", async () => {
  const { home, root, env } = await fixture();
  const linked = join(home, "linked");
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { env, encoding: "utf8" }).trim();
  git("worktree", "add", "--quiet", "--detach", "--no-checkout", linked, "HEAD");
  for (const dir of ["ai", "claude", "codex", "notifier"]) {
    await cp(join(root, dir), join(linked, dir), { recursive: true });
  }
  await mkdir(join(linked, "githooks"));
  await mkdir(join(home, ".codex"));
  git("config", "core.hooksPath", "original");
  const before = await readdir(home);
  const result = spawnSync("bash", [join(linked, "ai/scripts/bootstrap.sh")], {
    cwd: root, env, encoding: "utf8",
  });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /linked worktree/);
  assert.deepEqual(await readdir(home), before);
  assert.equal(git("config", "core.hooksPath"), "original");
});

test("a bootstrap copy outside Git can still deploy", async () => {
  const { home, root, run } = await fixture();
  await rename(join(root, ".git"), join(home, "saved-git"));
  run([]);
});
