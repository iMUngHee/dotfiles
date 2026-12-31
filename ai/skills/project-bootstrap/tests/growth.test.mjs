import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { growth, LIMITS } from "../scripts/growth.mjs";
import { BASH, esc, gateRepo, out, TIERED_CONFIG, vars, withRemote } from "./fixture.mjs";

const skill = new URL("../", import.meta.url);
const command = fileURLToPath(new URL("scripts/growth.mjs", skill));
const other = process.platform === "win32" ? "darwin" : "win32";

/** Commits per day on main, lines added per commit. */
function grown(t, { commits = 10, days = 10, lines = 1, subject = () => "feat: x", files = {} } = {}) {
  const root = fs.mkdtempSync(path.join(tmpdir(), "growth-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (args, input) => {
    const r = spawnSync("git", args, { cwd: root, env: vars(), encoding: "utf8", input });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const data = (text) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  const stream = [];
  const today = Math.floor(Date.now() / 86_400_000) * 86400;
  for (let day = days; day > 0; day -= 1) {
    for (let i = 0; i < commits; i += 1) {
      stream.push(`commit refs/heads/main\ncommitter F <f@example.invalid> ${today - day * 86400 + i} +0000\n${data(subject(i, day))}`);
      stream.push(`M 100644 inline src/part${i}.js\n${data(`// ${day}\n`.repeat(lines))}`);
    }
  }
  git(["init", "-q", "-b", "main"]);
  git(["fast-import", "--quiet"], stream.join(""));
  git(["reset", "-q", "--hard"]);
  const add = (named) => {
    for (const [name, text] of Object.entries(named)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), text);
    }
    git(["add", "-A"]);
  };
  add(files);
  return { root, git, add };
}
const record = (...entries) => ({ "ARCHITECTURE.md": entries.map((entry) => `- growth:${entry}\n`).join("") });
const next = (report) => report.match(/^Next device for this repository: ([a-z-]+)/)?.[1] ?? null;

test("at 99 commits review and OS coverage still count", (t) => {
  const { root } = grown(t, {
    commits: 9, days: 11, lines: 900, subject: () => "fix: again",
    files: { "a.js": `process.platform === "${other}"`, "b.js": `process.platform === "${other}"` },
  });
  const report = growth(root);
  assert.equal(next(report), "review");
  assert.match(report, /os-matrix:/);
  assert.doesNotMatch(report, /main-gate:/);
});

test("at 99 commits only fix subjects count toward the repair threshold", (t) => {
  const subjects = ["fix", "hotfix", "bugfix", "fixed", "Fix(part)"];
  const run = (count) => growth(grown(t, {
    commits: 9, days: 11, subject: (i, day) => i === 0 && day <= count ? subjects[day - 1] : "repair: fix",
  }).root);
  assert.equal(run(4), "");
  assert.match(run(5), /stronger-tests: src\/part0\.js changed in 5 fix commits/);
});

test("report missing or invalid durations alongside other signals", (t) => {
  const g = grown(t, { lines: 61 });
  for (const [time, issue] of [["", "missing"], [", full check 12 ms", "invalid"]]) {
    g.add(record(`main-gate installed at 100 (2026-01-01)${time}: hook`));
    const report = growth(g.root);
    assert.equal(next(report), "review");
    assert.match(report, new RegExp(`ARCHITECTURE[.]md:1.*${issue}.*full check 12 min`));
  }
});

test("a grown repository hears one device with its number, and the page that explains it", (t) => {
  const { root } = grown(t);
  const run = spawnSync(process.execPath, [command, root], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^Next device for this repository: main-gate: 100 commits on the default branch in 28 days \(threshold 100\)\nRead (.*) before proposing it\.\n$/);
  assert.ok(fs.existsSync(run.stdout.match(/Read (.*) before/)[1]));
});

test("a git that always colors its output changes no number", (t) => {
  const g = grown(t, { files: {
    ...record("main-gate installed at 100 (2026-01-01), full check 3 min: hook"),
    ...Object.fromEntries(["a.js", "b.js"].map((name) => [name, `process.platform === "${other}"`])),
    ".github/workflows/check.yml": "os: [ubuntu-latest, macos-latest, windows-latest]\n",
  } });
  g.git(["config", "color.ui", "always"]);
  g.git(["config", "grep.column", "true"]);
  assert.equal(growth(g.root), "");
});

test("the command works through a linked skill folder", (t) => {
  const { root } = grown(t);
  const link = path.join(root, "..", `${path.basename(root)}-link`);
  fs.symlinkSync(fileURLToPath(new URL("scripts", skill)), link, "junction");
  t.after(() => fs.rmSync(link, { force: true }));
  assert.equal(next(spawnSync(process.execPath, [path.join(link, "growth.mjs"), root], { encoding: "utf8" }).stdout), "main-gate");
});

test("an installed device stays silent and a refused one returns at twice its number", (t) => {
  const g = grown(t);
  g.add(record("main-gate installed at 40 (2026-01-01), full check 3 min: hook"));
  assert.equal(growth(g.root), "");
  g.add(record("main-gate declined at 60 (2026-01-01): one writer"));
  assert.equal(growth(g.root), "");
  g.add(record("main-gate declined at 50 (2026-01-01): one writer"));
  assert.equal(next(growth(g.root)), "main-gate");
});

test("a record counts from any folder of the repository, an example of one does not", (t) => {
  const g = grown(t, { files: record("main-gate installed at 100 (2026-01-01), full check 3 min: hook") });
  assert.equal(growth(path.join(g.root, "src")), "");
  g.add({ "ARCHITECTURE.md": "", "docs/tutorial.md": "Example: growth:main-gate installed at 12 (2026-01-01)\n" });
  assert.equal(next(growth(g.root)), "main-gate");
});

test("each device follows its own signal", async (t) => {
  const main = "main-gate installed at 100 (2026-01-01), full check 40 min: hook";
  await t.test("review excludes imports and shallow boundaries", (t) => {
    const day = (commits, lines) => grown(t, { days: 1, commits, lines });
    assert.equal(growth(day(1, 600).root), "");
    assert.equal(growth(day(2, 599).root), "");
    const g = day(2, 600);
    assert.equal(next(growth(g.root)), "review");
    g.git(["clone", "--no-local", "--depth=1", ".", "shallow"]);
    assert.equal(growth(path.join(g.root, "shallow")), "");
  });
  await t.test("merge-line: landings times full check minutes", (t) => {
    const g = grown(t, { commits: 40, days: 2, files: record(main) });
    for (const name of ["one", "two"]) {
      assert.equal(growth(g.root), "");
      g.git(["branch", name, g.git(["commit-tree", "main^{tree}", "-p", "main", "-m", name])]);
    }
    const report = (time) => {
      g.add(record(main.replace("40 min", time)));
      return growth(g.root);
    };
    assert.match(report("10 min"), /merge-line: 2 branches.*40 landings.*400 minutes/);
    assert.equal(report("9m"), "");
    assert.equal(next(report("12 min")), "merge-line");
    assert.equal(report("12m"), report("12 min"));
  });
  await t.test("os-matrix: code for a system without a runner", (t) => {
    const g = grown(t, { files: { ...record(main), "a.js": `process.platform === "${other}"`, "b.js": `process.platform === "${other}"` } });
    assert.equal(next(growth(g.root)), "os-matrix");
    g.add({ ".github/workflows/check.yml": "os: [ubuntu-latest, macos-latest, windows-latest]\n" });
    assert.equal(growth(g.root), "");
  });
  await t.test("os-matrix: each system counts for itself", (t) => {
    const g = grown(t, { files: { ...record(main), "a.c": "#ifdef _WIN32\n", "b.c": "#ifdef _WIN32\n", "c.c": "#ifdef __APPLE__\n", "d.c": "#ifdef __linux__\n" } });
    const report = growth(g.root);
    if (process.platform === "win32") return assert.equal(report, "");
    assert.match(report, /os-matrix: 2 code files branch for Windows, where no check runs/);
    g.add({ "b.c": "" });
    assert.equal(growth(g.root), "");
  });
  await t.test("stronger-tests: one file fixed again and again", (t) => {
    const g = grown(t, { days: 20, commits: 5, subject: (i) => (i === 1 ? "fix(part): again" : "feat: x"), files: record(main) });
    assert.match(growth(g.root), /^Next device for this repository: stronger-tests: src\/part1\.js changed in 20 fix commits/);
  });
});

test("design and retro run the command where it is", () => {
  for (const file of ["../../design/SKILL.md", "../../retro/SKILL.md"]) {
    const [, called] = fs.readFileSync(new URL(file, import.meta.url), "utf8").match(/`node "\$HOME\/\.config\/(\S+growth\.mjs)"`/) ?? [];
    assert.ok(called, file);
    assert.ok(fs.existsSync(new URL(`../../../../${called}`, import.meta.url)), called);
  }
});

test("the page names every device with the command's threshold", () => {
  const page = fs.readFileSync(new URL("references/growth.md", skill), "utf8");
  const rows = Object.fromEntries([...page.matchAll(/^\| \[([a-z-]+)\]\(#\1\) \| ([^|]*) \|/gm)].map(([, device, signal]) => [device, signal]));
  assert.deepEqual(Object.keys(rows), Object.keys(LIMITS));
  const words = { 2: "Two", 5: "five" };
  for (const [device, limit] of Object.entries(LIMITS)) assert.match(rows[device], new RegExp(`\\b${words[limit] ?? limit}\\b`), device);
});

/** A worktree of its own with one commit, ready to land. */
function branchOff(t, g, name, files) {
  const dir = `${g.root}-${name}`;
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  g.git("worktree", "add", "-q", "-b", name, dir, "origin/main");
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text);
  g.git("-C", dir, "add", "-A");
  g.git("-C", dir, "commit", "-qm", name);
  return dir;
}
const land = (dir) => new Promise((resolve) => {
  const child = spawn(BASH, [path.join(dir, "scripts/land.sh")], { cwd: dir, env: vars(), timeout: 60_000 });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
  child.on("close", (status) => resolve({ status, output }));
});
const landRepo = (t, config = TIERED_CONFIG) => withRemote(t, { config, files: { "scripts/land.sh": fs.readFileSync(new URL("assets/land.sh", skill), "utf8"), shared: "start\n" } });
const landed = (g) => g.git("ls-tree", "--name-only", "-r", "refs/remotes/origin/main").split("\n");
const lineIsFree = (g) => assert.equal(g.git("for-each-ref", "refs/land"), "");

test("branches that land at the same moment arrive one after another, each checked on the last", async (t) => {
  const seen = path.join(tmpdir(), `land-seen-${process.pid}`);
  t.after(() => fs.rmSync(seen, { force: true }));
  const g = landRepo(t, TIERED_CONFIG.replace("test ! -e broken", `bash -c 'ls | grep -c "^new-" >> "${seen.replaceAll("\\", "/")}"; sleep 1'`));
  const dirs = ["one", "two", "three"].map((name) => branchOff(t, g, name, { [`new-${name}`]: "" }));
  for (const { status, output } of await Promise.all(dirs.map(land))) assert.equal(status, 0, output);
  assert.deepEqual(landed(g).filter((name) => name.startsWith("new-")), ["new-one", "new-three", "new-two"]);
  assert.equal(g.git("rev-list", "--count", "--min-parents=2", "refs/remotes/origin/main"), "0");
  assert.deepEqual(fs.readFileSync(seen, "utf8").trim().split("\n").map(Number), [1, 2, 3]);
  lineIsFree(g);
});

test("a conflict, a failed check and a landing that died leave the line free", async (t) => {
  const g = landRepo(t);
  const [first, second, broken] = [
    branchOff(t, g, "first", { shared: "first\n" }),
    branchOff(t, g, "second", { shared: "second\n" }),
    branchOff(t, g, "bad", { broken: "" }),
  ];
  const gone = spawnSync(BASH, ["-c", "echo $$"], { encoding: "utf8" }).stdout.trim();
  const blob = spawnSync("git", ["hash-object", "-w", "--stdin"], { cwd: g.root, env: vars(), encoding: "utf8", input: `${gone} crashed 0 0\n` }).stdout.trim();
  g.git("update-ref", "refs/land/turn", blob);
  assert.equal((await land(first)).status, 0);
  lineIsFree(g);

  const conflict = await land(second);
  assert.equal(conflict.status, 1);
  assert.match(conflict.output, /second conflicts with main/);
  assert.equal(g.git("-C", second, "status", "--porcelain"), "");
  assert.equal(g.git("-C", second, "rev-parse", "--abbrev-ref", "HEAD"), "second");
  lineIsFree(g);

  const failed = await land(broken);
  assert.equal(failed.status, 1);
  assert.match(failed.output, esc("the full check failed on top of the newest main"));
  assert.ok(!landed(g).includes("broken"));
  lineIsFree(g);
});

test("a landing goes again when another machine lands during its check", async (t) => {
  const g = landRepo(t);
  const dir = branchOff(t, g, "slow", { "new-slow": "" });
  // The first full check on this branch lets the other machine push first.
  const elsewhere = `${g.root}-elsewhere`;
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  g.git("clone", "-q", g.remote, elsewhere);
  fs.writeFileSync(path.join(elsewhere, "new-other"), "");
  g.git("-C", elsewhere, "add", "-A");
  g.git("-C", elsewhere, "commit", "-qm", "other");
  const posix = (name) => name.replaceAll("\\", "/");
  fs.writeFileSync(path.join(dir, "scripts/check-config.sh"), TIERED_CONFIG.replace("test ! -e broken", `git -C "${posix(elsewhere)}" push -q origin HEAD:main`));
  g.git("-C", dir, "commit", "-qam", "check that takes a while");
  const result = await land(dir);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /main moved during the check; going again/);
  assert.deepEqual(landed(g).filter((name) => name.startsWith("new-")), ["new-other", "new-slow"]);
});

test("a branch with a merge is refused, because a rebase drops what only the merge holds", async (t) => {
  const g = landRepo(t);
  const dir = branchOff(t, g, "merged", { "new-one": "" });
  g.git("-C", dir, "checkout", "-q", "-b", "side", "origin/main");
  g.git("-C", dir, "commit", "-q", "--allow-empty", "-m", "side");
  g.git("-C", dir, "checkout", "-q", "merged");
  g.git("-C", dir, "merge", "-q", "--no-ff", "--no-commit", "side");
  fs.writeFileSync(path.join(dir, "only-in-merge"), "");
  g.git("-C", dir, "add", "-A");
  g.git("-C", dir, "commit", "-qm", "merge side");
  const before = g.git("-C", dir, "rev-parse", "HEAD");
  const result = await land(dir);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /merged holds a merge commit/);
  assert.equal(g.git("-C", dir, "rev-parse", "HEAD"), before);
  lineIsFree(g);
});

test("the timing commands compare two versions and stop when one fails", (t) => {
  const page = fs.readFileSync(new URL("references/verification.md", skill), "utf8");
  const [, block] = page.match(/## Comparing speed[\s\S]*?```bash\n([\s\S]*?)```/);
  const dir = fs.mkdtempSync(path.join(tmpdir(), "timing-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const time = (a, b) => {
    for (const [name, body] of [["a", a], ["b", b]]) fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return spawnSync(BASH, ["-c", block], { cwd: dir, env: vars(), encoding: "utf8" });
  };
  const good = time("sleep 0.02", "true");
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /^[ab] median 0\.\d+ from 0\.\d+ to 0\.\d+\n[ab] median .*\n$/);
  const bad = time("exit 1", "true");
  assert.notEqual(bad.status, 0);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /\.\/a failed/);
});

test("the CI step checks every commit of a push, or the last one when the base is not there", (t) => {
  const workflow = fs.readFileSync(new URL("assets/ci.yml", skill), "utf8");
  const [, step] = workflow.match(/- run: \|\n((?: {10}.*\n)+) {8}env:\n {10}CHECK_BASE: .*github\.event\.before \}\}\n/) ?? [];
  assert.ok(step, "no step that takes the base of a push");
  const g = gateRepo(t, { files: { frozen: "1\n" }, config: `tool_versions() { :; }
register_checks() {
  check freeze full "frozen may not change" -- bash -c 'git diff --quiet "$CHECK_RESOLVED_BASE" HEAD -- frozen'
}
` });
  const before = g.git("rev-parse", "HEAD");
  g.put("frozen", "2\n");
  g.commit("changes what may not change");
  g.put("other", "");
  g.commit("something else");
  const run = (base) => spawnSync(BASH, ["-e", "-c", step], { cwd: g.root, env: vars({ CHECK_BASE: base }), encoding: "utf8" });
  assert.notEqual(run(before).status, 0);
  for (const none of ["", "0".repeat(40), "1".repeat(40)]) assert.equal(run(none).status, 0, out(run(none)));
});
