import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

// Every fixture root this file creates, removed once all tests have run.
const tempDirs = [];
after(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

// claude/scripts/sync-back.sh copies repo-tracked settings back from the deployed
// ~/.claude/settings.json. An entry the repo added but never deployed is not in
// the deployed file yet; bootstrap's record of what the repo contributed
// (~/.claude/.settings-repo-managed.json) tells it apart from an entry that was
// deployed and then removed in the UI.

const repo = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const json = (value) => JSON.stringify(value, null, 2) + "\n";

async function fixture({ repoSettings, deployed, record }) {
  const root = await mkdtemp(join(tmpdir(), "sync-back-settings-"));
  tempDirs.push(root);
  const home = join(root, "home");
  for (const path of ["claude/scripts/sync-back.sh", "ai/scripts/sync-back.sh", "githooks/pre-commit"]) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await copyFile(join(repo, path), join(root, path));
    await chmod(join(root, path), 0o755);
  }
  await writeFile(join(root, "claude", "settings.json"), json(repoSettings));
  await mkdir(join(home, ".claude"), { recursive: true });
  await writeFile(join(home, ".claude", "settings.json"), json(deployed));
  if (record) await writeFile(join(home, ".claude", ".settings-repo-managed.json"), json(record));
  const env = { ...process.env, HOME: home };
  // Do not inherit Git's hook/rebase repository selection into the fixture.
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) delete env[key];
  const settingsPath = join(root, "claude", "settings.json");
  const sync = async () => {
    const r = spawnSync("bash", [join(root, "claude", "scripts", "sync-back.sh")], { cwd: root, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return JSON.parse(await readFile(settingsPath, "utf8"));
  };
  const check = () => {
    const r = spawnSync("bash", [join(root, "ai", "scripts", "sync-back.sh"), "--check"], { cwd: root, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout;
  };
  const git = (...args) => execFileSync("git", args, { cwd: root, env, encoding: "utf8" }).trim();
  const gitOutput = (...args) => {
    const r = spawnSync("git", args, { cwd: root, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout + r.stderr;
  };
  return { root, home, settingsPath, sync, check, git, gitOutput };
}

const record = (allow, deny = [], env = []) => ({ allow, deny, ask: [], env });

test("(1) allow and deny entries the repo added and never deployed are kept", async () => {
  const f = await fixture({
    repoSettings: { permissions: { allow: ["Bash(a*)", "Bash(new*)"], deny: ["Bash(rm*)"] } },
    deployed: { permissions: { allow: ["Bash(a*)"], deny: [] } },
    record: record(["Bash(a*)"]),
  });
  const synced = await f.sync();
  assert.deepEqual(synced.permissions.allow, ["Bash(a*)", "Bash(new*)"]);
  assert.deepEqual(synced.permissions.deny, ["Bash(rm*)"]);
});

test("(2) an env key the repo added and never deployed is kept with the repo value", async () => {
  const f = await fixture({
    repoSettings: { permissions: { allow: [], deny: [] }, env: { KEEP: "repo", ADDED: "repo-value" } },
    deployed: { permissions: { allow: [], deny: [] }, env: { KEEP: "deployed" } },
    record: record([], [], ["KEEP"]),
  });
  assert.deepEqual((await f.sync()).env, { ADDED: "repo-value", KEEP: "deployed" });
});

test("(3) an entry deployed earlier and removed in the UI is dropped", async () => {
  const f = await fixture({
    repoSettings: { permissions: { allow: ["Bash(a*)", "Bash(gone*)"], deny: ["Bash(x*)", "Bash(y*)"] } },
    deployed: { permissions: { allow: ["Bash(a*)"], deny: ["Bash(x*)"] } },
    record: record(["Bash(a*)", "Bash(gone*)"], ["Bash(x*)", "Bash(y*)"]),
  });
  const synced = await f.sync();
  assert.deepEqual(synced.permissions.allow, ["Bash(a*)"]);
  assert.deepEqual(synced.permissions.deny, ["Bash(x*)"]);
});

test("(4) an entry deleted from the repo stays deleted while it is still deployed", async () => {
  const f = await fixture({
    repoSettings: { permissions: { allow: ["Bash(a*)"], deny: [] } },
    deployed: { permissions: { allow: ["Bash(a*)", "Bash(b*)"], deny: [] } },
    record: record(["Bash(a*)", "Bash(b*)"]),
  });
  assert.deepEqual((await f.sync()).permissions.allow, ["Bash(a*)"]);
});

test("(5) an env key deployed earlier and removed from the deployed file is dropped", async () => {
  const f = await fixture({
    repoSettings: { permissions: { allow: [], deny: [] }, env: { KEEP: "repo", GONE: "repo" } },
    deployed: { permissions: { allow: [], deny: [] }, env: { KEEP: "deployed" } },
    record: record([], [], ["GONE", "KEEP"]),
  });
  assert.deepEqual((await f.sync()).env, { KEEP: "deployed" });
});

test("(6) without a record every undeployed repo entry counts as an addition", async () => {
  const f = await fixture({
    repoSettings: { permissions: { allow: ["Bash(a*)", "Bash(new*)"], deny: [] } },
    deployed: { permissions: { allow: ["Bash(a*)"], deny: [] } },
  });
  assert.deepEqual((await f.sync()).permissions.allow, ["Bash(a*)", "Bash(new*)"]);
});

test("(7) with nothing added the deployed order is kept as before", async () => {
  const f = await fixture({
    repoSettings: { permissions: { allow: ["Bash(a*)", "Bash(b*)"], deny: [] } },
    deployed: { permissions: { allow: ["Bash(b*)", "Bash(a*)"], deny: [] } },
    record: record(["Bash(a*)", "Bash(b*)"]),
  });
  assert.deepEqual((await f.sync()).permissions.allow, ["Bash(b*)", "Bash(a*)"]);
});

test("(8) a repo value holding a __TOKEN__ is restored over the deployed expansion", async () => {
  const f = await fixture({
    repoSettings: { permissions: { allow: [], deny: [] }, env: { DIRS: "a__PATH_LIST_SEP__b" } },
    deployed: { permissions: { allow: [], deny: [] }, env: { DIRS: "a:b" } },
    record: record([], [], ["DIRS"]),
  });
  assert.deepEqual((await f.sync()).env, { DIRS: "a__PATH_LIST_SEP__b" });
});

test("(9) a record with mistyped fields reads as empty instead of failing", async () => {
  const f = await fixture({
    repoSettings: { permissions: { allow: ["Bash(a*)", "Bash(new*)"], deny: [] } },
    deployed: { permissions: { allow: ["Bash(a*)"], deny: [] } },
    record: { allow: "Bash(new*)", deny: null, env: 3 },
  });
  assert.deepEqual((await f.sync()).permissions.allow, ["Bash(a*)", "Bash(new*)"]);
});

const hook = (command) => ({ type: "command", command });
const hooks = (...commands) => ({ Stop: [{ matcher: "", hooks: commands.map(hook) }] });
const noPerms = { allow: [], deny: [] };

test("(10) a hook the repo added and never deployed is kept", async () => {
  const deployed = hooks("pager hook");
  const f = await fixture({
    repoSettings: { permissions: noPerms, hooks: hooks("pager hook", "gaebu hook claude") },
    deployed: { permissions: noPerms, hooks: deployed },
    record: { ...record([]), hooks: deployed },
  });
  assert.deepEqual((await f.sync()).hooks, hooks("pager hook", "gaebu hook claude"));
});

test("(11) a hook changed in the UI since the last deploy is synced back", async () => {
  const f = await fixture({
    repoSettings: { permissions: noPerms, hooks: hooks("pager hook") },
    deployed: { permissions: noPerms, hooks: hooks("pager hook", "added in the UI") },
    record: { ...record([]), hooks: hooks("pager hook") },
  });
  assert.deepEqual((await f.sync()).hooks, hooks("pager hook", "added in the UI"));
});

test("(12) a record without hooks keeps the deployed hooks, as before", async () => {
  const f = await fixture({
    repoSettings: { permissions: noPerms, hooks: hooks("pager hook", "gaebu hook claude") },
    deployed: { permissions: noPerms, hooks: hooks("pager hook") },
    record: record([]),
  });
  assert.deepEqual((await f.sync()).hooks, hooks("pager hook"));
});

// A deploy appends a key the machine did not have yet, so the deployed order
// depends on when each machine got the key.
test("(13) the repo's top-level key order survives a different deployed order", async () => {
  const f = await fixture({
    repoSettings: { permissions: noPerms, added: false, kept: "repo" },
    deployed: { kept: "ui-edit", local: true, permissions: noPerms, added: false },
    record: record([]),
  });
  const synced = await f.sync();
  assert.deepEqual(Object.keys(synced), ["permissions", "added", "kept"]);
  assert.equal(synced.kept, "ui-edit");
});

test("(14) nested keys keep the repo order, with keys added in the UI after them", async () => {
  const f = await fixture({
    repoSettings: { permissions: noPerms, enabledPlugins: { a: true, b: { x: 1, y: 2 }, c: true } },
    deployed: { permissions: noPerms, enabledPlugins: { ui: true, c: false, a: true, b: { y: 2, x: 1 } } },
    record: record([]),
  });
  const { enabledPlugins } = await f.sync();
  assert.equal(JSON.stringify(enabledPlugins), '{"a":true,"b":{"x":1,"y":2},"c":false,"ui":true}');
});

test("(15) a key the repo added is kept until deployed, and dropped once removed after a deploy", async () => {
  const repoSettings = { permissions: { ...noPerms, ask: ["Bash(git push*)"] }, enabledPlugins: { a: true, b: true }, added: 1 };
  const deployed = { permissions: noPerms, enabledPlugins: { a: false } };
  const before = { permissions: noPerms, enabledPlugins: { a: true } };
  const undeployed = await fixture({ repoSettings, deployed, record: { ...record([]), repo: before } });
  assert.deepEqual(await undeployed.sync(), { ...repoSettings, enabledPlugins: { a: false, b: true } });
  const removed = await fixture({ repoSettings, deployed, record: { ...record([]), repo: repoSettings } });
  assert.deepEqual(await removed.sync(), deployed);
});

test("--check names the keys a sync would change and writes nothing", async () => {
  const repoSettings = { permissions: { allow: ["Bash(a*)"], deny: [] }, model: "repo", language: "ko" };
  const f = await fixture({ repoSettings, deployed: { ...repoSettings, model: "ui", local: true }, record: record(["Bash(a*)"]) });
  assert.match(f.check(), /differs from claude\/settings\.json in: model\n/);
  assert.equal(await readFile(f.settingsPath, "utf8"), json(repoSettings));
  await f.sync();
  assert.equal(f.check(), "");
});

for (const args of [["--check"], []]) {
  test(`sync-back.sh${args.map((arg) => ` ${arg}`).join("")} leaves no file behind when it cannot compare the deployed settings`, async () => {
    const f = await fixture({ repoSettings: { permissions: noPerms }, deployed: { permissions: { allow: "oops" } } });
    const scratch = join(f.root, "scratch");
    await mkdir(scratch);
    const script = join(f.root, "claude/scripts/sync-back.sh");
    const r = spawnSync("bash", [script, ...args], { env: { ...process.env, HOME: f.home, TMPDIR: scratch }, encoding: "utf8" });
    assert.notEqual(r.status, 0);
    assert.deepEqual(await readdir(scratch), []);
    assert.deepEqual((await readdir(join(f.root, "claude"))).sort(), ["scripts", "settings.json"]);
  });
}

test("(C2) a commit through githooks/pre-commit reports a changed deployed setting and keeps the staged one", async () => {
  const f = await fixture({
    repoSettings: { permissions: noPerms, model: "repo" },
    deployed: { permissions: noPerms, model: "ui" },
    record: record([]),
  });
  // The hook leaves a checkout without the first file alone.
  for (const path of ["ai/lib/repo-suites.sh", "codex/scripts/pre-commit-sensitive-scan.sh"]) {
    await mkdir(join(f.root, dirname(path)), { recursive: true });
    await writeFile(join(f.root, path), "#!/bin/bash\n", { mode: 0o755 });
  }
  f.git("init", "-q", "-b", "main");
  f.git("config", "user.email", "fixture@example.com");
  f.git("config", "user.name", "Fixture");
  f.git("config", "core.hooksPath", "githooks");
  f.git("add", "-A");
  f.git("commit", "-qm", "fixture");
  await writeFile(join(f.root, "ai/note.md"), "note\n");
  f.git("add", "-A");
  const output = f.gitOutput("commit", "-qm", "change");
  assert.match(output, /differs from claude\/settings\.json in: model/);
  assert.equal(JSON.parse(f.git("show", "HEAD:claude/settings.json")).model, "repo");
  assert.equal(f.git("status", "--porcelain", "--", "claude"), "");
});
