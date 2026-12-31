import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { env as processEnv, execPath } from "node:process";
import test, { after } from "node:test";

const repo = join(import.meta.dirname, "../../..");
const isWindows = process.platform === "win32";
const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

// Do not inherit the repository a calling Git hook selected.
const baseEnv = { ...processEnv };
for (const key of execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n")) delete baseEnv[key];

function repoSuites(root, mode, paths, env = baseEnv) {
  const r = spawnSync("bash", [join(root, "ai/lib/repo-suites.sh"), mode], { cwd: root, env, encoding: "utf8", input: paths.join("\n") + "\n" });
  return { status: r.status, output: r.stdout + r.stderr };
}
const suitesFor = (...paths) => {
  const { status, output } = repoSuites(repo, "list", paths);
  assert.equal(status, 0, output);
  return output.split("\n").filter(Boolean);
};

const tracked = execFileSync("git", ["-c", "core.quotePath=false", "ls-files"], { cwd: repo, encoding: "utf8" }).split("\n").filter(Boolean);
// These run for every script, so they say nothing about a script being tested.
const self = "ai/lib/tests/repo-suites.test.mjs";
const FOR_EVERY_SCRIPT = [self, "ai/tests/bash-3.test.mjs"];

// ── The table against the repository ───────────────────────────────────────────

// Files no suite reads, and why that is accepted. Anything else needs a row in
// repo-suites.sh or a test beside it.
const UNTESTED = {
  "ai/.gitignore": "ignore list",
  "claude/.gitignore": "ignore list",
  "claude/hooks/notify.sh": "drives the desktop notifier; the Stop tests replace it with a stub",
  "claude/keybindings.json": "read by Claude Code alone",
  "codex/hooks/gaebu-hook.sh": "passes its input to the gaebu program",
  "codex/hooks/notify.sh": "drives the desktop notifier; the Stop tests replace it with a stub",
  "codex/scripts/sensitive-patterns.local.example": "sample of a private file",
  "lib/agent-clis.sh": "installer that uses the network",
  "lib/aws-cli.sh": "installer that uses the network",
  "lib/go-tools.sh": "installer that uses the network",
  "lib/tmux-plugins.sh": "installer that uses the network",
};

test("every script, source and setting selects a suite or is listed as untested", () => {
  const files = tracked.filter((path) => /^(ai|claude|codex|githooks|lib)\//.test(path) && !path.endsWith(".md") && !FOR_EVERY_SCRIPT.includes(path));
  const without = files.filter((path) => suitesFor(path).every((suite) => FOR_EVERY_SCRIPT.includes(suite)));
  assert.deepEqual(without.sort(), Object.keys(UNTESTED).sort());
});

// Names a test uses for the files of its own fixture that also exist here.
const FIXTURE_NAMES = {
  "ai/scripts/tests/bootstrap-backup.test.mjs": ["claude/scripts/bootstrap.sh", "codex/scripts/bootstrap.sh", "notifier/linux/build.sh", "notifier/macos/build.sh"],
  "ai/scripts/tests/bootstrap-deploy.test.mjs": ["ai/AGENTS.manifest", "ai/PERSONAL.md", "claude/CLAUDE.md", "claude/settings.json", "codex/DEVGUARD.md", "notifier/linux/build.sh", "notifier/macos/build.sh"],
  "ai/tests/git-hooks.test.mjs": ["ai/scripts/bootstrap.sh", "ai/scripts/sync-back.sh", "ai/scripts/vendor.sh"],
  "ai/scripts/tests/sync-back-settings.test.mjs": ["ai/lib/repo-suites.sh", "claude/settings.json", "codex/scripts/pre-commit-sensitive-scan.sh"],
};

test("a test runs when a file it names changes", () => {
  const files = new Set(tracked);
  const missing = [];
  for (const path of tracked.filter((file) => file.endsWith(".test.mjs") && file !== self)) {
    const source = readFileSync(join(repo, path), "utf8");
    const named = new Set();
    const literal = String.raw`(?:"[^"\n]*"|'[^'\n]*')`;
    for (const [, base, args] of source.matchAll(new RegExp(String.raw`(?:join|resolve)\((repo|here),((?:\s*${literal}\s*,?)+)\)`, "g"))) {
      const parts = args.match(new RegExp(literal, "g")).map((part) => part.slice(1, -1));
      named.add(posix.join(base === "here" ? posix.dirname(path) : "", ...parts));
    }
    for (const [text] of source.matchAll(new RegExp(literal, "g"))) {
      const value = text.slice(1, -1);
      named.add(value.startsWith(".") ? posix.join(posix.dirname(path), value) : value);
    }
    // npm runs the product-craft tests that need installed packages.
    const suite = path.includes("/deps-tests/") ? "npm:ai/skills/product-craft" : path;
    for (const name of named) {
      if (!files.has(name) || !name.includes("/") || FIXTURE_NAMES[path]?.includes(name)) continue;
      if (!suitesFor(name).includes(suite)) missing.push(`${name} -> ${suite}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("the table names only suites and files that exist", () => {
  const table = readFileSync(join(repo, "ai/lib/repo-suites.sh"), "utf8").split("<<'TABLE'\n")[1].split("\nTABLE\n")[0];
  const stale = [];
  for (const row of table.split("\n")) {
    const [suites, globs] = row.split(" <- ").map((side) => side.trim().split(/\s+/));
    for (const suite of suites) if (!existsSync(join(repo, suite.replace(/^[a-z]+:/, "")))) stale.push(suite);
    for (const glob of globs) {
      const pattern = new RegExp(`^${glob.replace(/[.+()]/g, "\\$&").replace(/\*/g, ".*")}$`);
      if (!tracked.some((path) => pattern.test(path))) stale.push(glob);
    }
  }
  assert.deepEqual(stale, []);
});

test("a project bootstrap asset selects all its skill tests", () => {
  const skill = "ai/skills/project-bootstrap";
  const tests = tracked.filter((path) => path.startsWith(skill + "/tests/") && path.endsWith(".test.mjs"));
  assert.ok(tests.length > 0);
  assert.deepEqual(suitesFor(skill + "/assets/check.sh"), [...FOR_EVERY_SCRIPT, ...tests].sort());
});

test("a change selects its own suites and no other", () => {
  assert.deepEqual(suitesFor("ai/evals/run.mjs"), ["ai/evals/grade.test.mjs", self]);
  assert.deepEqual(suitesFor("ai/evals/cases/sample/prompt.txt"), ["ai/evals/grade.test.mjs", self]);
  assert.deepEqual(suitesFor("ai/skills/korean-wording/wordlist.tsv"), [self, "ai/skills/korean-wording/check.test.mjs"]);
  assert.deepEqual(suitesFor("ai/lib/new-script-without-extension"), [self]);
  assert.deepEqual(suitesFor("ai/scripts/tests/vendor.test.mjs"), [self, "ai/scripts/tests/vendor.test.mjs"]);
  assert.deepEqual(suitesFor("ai/lib/tests/no-longer-here.test.mjs", "ai/skills/no-longer-here/notes.md"), [self, "go:ai/tests/frontmatter"]);
  assert.deepEqual(suitesFor("claude/mods/pm-band/hooks/plan.ts"), [self, "go:ai/tests/frontmatter", "plugin:claude/mods/pm-band"]);
  assert.deepEqual(suitesFor("README.md", "windows/README.md"), []);
});

// Node tells tests apart by the line that calls test(). Two files that share such
// a line share its result, and the second try would take a failure for a pass.
test("only test files define tests", () => {
  const shared = tracked.filter((path) => /\.[cm]?[jt]s$/.test(path) && !/\.test\.[cm]?[jt]s$/.test(path) &&
    existsSync(join(repo, path)) && /["']node:test["']/.test(readFileSync(join(repo, path), "utf8")));
  assert.deepEqual(shared, []);
});

// ── Running suites, in a repository of its own ─────────────────────────────────

// ai/skills/<name>/ holds a SKILL.md and a test that passes while it says "good".
function fixture(...skills) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "repo-suites-")));
  roots.push(root);
  const main = join(root, "main");
  mkdirSync(join(main, "ai/lib"), { recursive: true });
  copyFileSync(join(repo, "ai/lib/repo-suites.sh"), join(main, "ai/lib/repo-suites.sh"));
  for (const name of skills) {
    const dir = join(main, "ai/skills", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "good\n");
    writeFileSync(join(dir, "skill.test.mjs"), `import assert from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
test("${name} says good", () => assert.equal(readFileSync(new URL("SKILL.md", import.meta.url), "utf8"), "good\\n"));
`);
  }
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: baseEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(main, "init", "-q", "-b", "main");
  git(main, "config", "user.email", "fixture@example.com");
  git(main, "config", "user.name", "Fixture");
  git(main, "add", "-A");
  git(main, "commit", "-qm", "base");
  const skill = (name, checkout = main) => join(checkout, "ai/skills", name, "SKILL.md");
  return { root, main, git, skill };
}

test("a suite with no executed tests cannot pass, even on retry", () => {
  const f = fixture("one");
  writeFileSync(join(dirname(f.skill("one")), "skill.test.mjs"),
    'import test from "node:test"; test.skip("unavailable", () => {});\n');
  const result = repoSuites(f.main, "run", ["ai/skills/one/SKILL.md"], { ...baseEnv, REPO_SUITES_RETRY: "1" });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /no tests ran/i);
  assert.doesNotMatch(result.output, /PASSED|FLAKY/);
});

test("an empty file reported by Node as a passing file is not a test", () => {
  const f = fixture("one");
  writeFileSync(join(dirname(f.skill("one")), "skill.test.mjs"), "");
  const result = repoSuites(f.main, "run", ["ai/skills/one/SKILL.md"]);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /no tests ran/i);
  assert.doesNotMatch(result.output, /PASSED/);
});

test("a Go failure stays visible above later passes", {
  skip: spawnSync("go", ["version"]).status !== 0 && "Go unavailable",
}, () => {
  const { main } = fixture();
  const dir = join(main, "ai/tests/frontmatter");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "go.mod"), "module fixture\n\ngo 1.22\n");
  writeFileSync(join(dir, "many_test.go"), [
    'package fixture',
    'import "testing"',
    'func TestEarly(t *testing.T) { t.Fatal("missing header") }',
    ...Array.from({ length: 50 }, (_, i) => `func TestLater${i}(t *testing.T) { t.Log("later output") }`),
  ].join("\n"));
  const failed = repoSuites(main, "run", ["ai/tests/frontmatter/many_test.go"]);
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /missing header/);
  assert.match(failed.output, /TestEarly/);
  assert.doesNotMatch(failed.output, /later output/);
  writeFileSync(join(dir, "many_test.go"), "package fixture\n");
  const empty = repoSuites(main, "run", ["ai/tests/frontmatter/many_test.go"]);
  assert.equal(empty.status, 1, empty.output);
  assert.match(empty.output, /no tests ran/i);
});

test("the last 40 lines of Go and plain diagnostics report what was omitted", {
  skip: isWindows && "shell stand-ins on PATH",
}, () => {
  const { root, main } = fixture();
  for (const [runner, path] of [["go", "ai/tests/frontmatter"], ["nvim", "nvim/tests/file_ref_spec.lua"]]) {
    mkdirSync(join(main, path), { recursive: true });
    writeFileSync(join(root, runner), "#!/bin/bash\nfor i in {1..41}; do echo line-$i; done\nexit 1\n", { mode: 0o755 });
    const result = repoSuites(main, "run", [path + "/fixture"], { ...baseEnv, PATH: root + ":" + baseEnv.PATH });
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.output, /^line-1$/m);
    assert.match(result.output, /^line-41$/m);
    assert.match(result.output, /TRUNCATED.*40 of 41 lines/);
  }
});

test("each non-Node runner must report a passing test", { skip: isWindows && "shell stand-ins on PATH" }, () => {
  const { root, main } = fixture();
  const bin = join(root, "bin");
  mkdirSync(bin);
  const env = { ...baseEnv, PATH: bin + ":" + baseEnv.PATH };
  for (const [runner, path, empty, passed] of [
    ["go", "ai/tests/frontmatter", '{"Action":"pass","Package":"fixture"}', '{"Action":"pass","Package":"fixture","Test":"TestOne"}'],
    ["npm", "ai/skills/backlog", "# pass 0", "# pass 1"],
    ["nvim", "nvim/tests/file_ref_spec.lua", "ALL PASS (0)", "ALL PASS (1)"],
    ["claude", "claude/mods/demo", " 0 pass", " 1 pass"],
  ]) {
    mkdirSync(join(main, path, "node_modules"), { recursive: true });
    const run = (summary) => {
      writeFileSync(join(bin, runner), "#!/bin/bash\nprintf '%s\\n' '" + summary + "'\n", { mode: 0o755 });
      return repoSuites(main, "run", [path + "/fixture"], env);
    };
    const result = run(empty);
    assert.equal(result.status, 1, runner + result.output);
    assert.match(result.output, /no tests ran/i);
    const ok = run(passed);
    assert.equal(ok.status, 0, ok.output);
    assert.match(ok.output, /^PASSED /m);
  }
});

test("run reports each suite, keeps going after a failure and exits 1", () => {
  const f = fixture("one", "two");
  writeFileSync(f.skill("one"), "bad\n");
  const paths = ["ai/skills/one/SKILL.md", "ai/skills/two/SKILL.md"];
  const failed = repoSuites(f.main, "run", paths);
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /^FAILED .*ai\/skills\/one\/skill\.test\.mjs.*\n✖ one says good/m, "the names come first");
  assert.match(failed.output, /one says good/);
  assert.match(failed.output, /bad/);

  const file = join(dirname(f.skill("one")), "skill.test.mjs");
  const working = readFileSync(file, "utf8");
  writeFileSync(file, 'import test from "node:test";\ntest("one", () => { throw new Error("long\\n".repeat(200)); });\n');
  writeFileSync(f.skill("two"), "another reason\n");
  const both = repoSuites(f.main, "run", paths);
  assert.match(both.output, /long\n[\s\S]*another reason/, "a long failure does not hide the next one");

  assert.match(both.output, /TRUNCATED.*\d+ of \d+ lines/);

  writeFileSync(file, working);
  writeFileSync(f.skill("one"), "good\n");
  writeFileSync(f.skill("two"), "good\n");
  const passed = repoSuites(f.main, "run", paths);
  assert.equal(passed.status, 0, passed.output);
  assert.match(passed.output, /^PASSED .*one\/skill\.test\.mjs.*two\/skill\.test\.mjs$/m);
});

test("a second try passes a test that fails once, names it and leaves the others alone", () => {
  const f = fixture("one");
  const file = join(dirname(f.skill("one")), "skill.test.mjs");
  const log = join(f.root, "log");
  writeFileSync(file, `import { appendFileSync, readFileSync } from "node:fs";
import test from "node:test";
const log = ${JSON.stringify(log)};
test("steady", () => appendFileSync(log, "steady " + process.env.REPO_SUITES_RETRY + "\\n"));
test("slow once", () => {
  appendFileSync(log, "slow\\n");
  if (readFileSync(log, "utf8").split("slow").length === 2) throw new Error("took too long");
});
`);
  const run = (env) => {
    rmSync(log, { force: true });
    return repoSuites(f.main, "run", ["ai/skills/one/SKILL.md"], { ...baseEnv, ...env });
  };
  const once = run({ REPO_SUITES_RETRY: "" });
  assert.equal(once.status, 1, once.output);
  assert.doesNotMatch(once.output, /FLAKY/);

  const retried = run({ REPO_SUITES_RETRY: "1" });
  assert.equal(retried.status, 0, retried.output);
  assert.match(retried.output, /^PASSED .*one\/skill\.test\.mjs$/m);
  assert.match(retried.output, /^FLAKY slow once/m);
  assert.match(retried.output, /took too long/);
  assert.equal(readFileSync(log, "utf8"), "steady undefined\nslow\nslow\n", "the tests themselves do not see the setting");

  writeFileSync(file, 'import test from "node:test";\ntest("broken", () => { throw new Error("always"); });\n');
  const broken = run({ REPO_SUITES_RETRY: "1" });
  assert.equal(broken.status, 1, broken.output);
  assert.match(broken.output, /^FAILED .*\n✖ broken/m);
  assert.doesNotMatch(broken.output, /FLAKY|PASSED/);
});

test("run starts one browser suite at a time", () => {
  const f = fixture();
  const tests = join(f.main, "ai/skills/browser/tests");
  mkdirSync(tests, { recursive: true });
  for (const name of ["one", "two", "three"]) {
    writeFileSync(join(tests, `${name}.test.mjs`), `import { mkdirSync, rmdirSync } from "node:fs";
import test from "node:test";
import { setTimeout } from "node:timers/promises";
const busy = new URL("busy", import.meta.url);
test("${name}", async () => { mkdirSync(busy); await setTimeout(300); rmdirSync(busy); });
`);
  }
  const { status, output } = repoSuites(f.main, "run", ["ai/skills/browser/tests/one.test.mjs"]);
  assert.equal(status, 0, output);
  assert.match(output, /^PASSED .*one\.test\.mjs.*three\.test\.mjs.*two\.test\.mjs$/m);
});

test("run names the suites it could not run", { skip: isWindows && "a PATH of links needs symlinks" }, () => {
  const f = fixture("one");
  const bin = join(f.root, "bin");
  mkdirSync(bin);
  for (const name of ["awk", "bash", "cat", "dirname", "find", "git", "grep", "head", "mktemp", "rm", "sed", "sort", "tail"]) {
    symlinkSync(execFileSync("bash", ["-c", `command -v ${name}`], { encoding: "utf8" }).trim(), join(bin, name));
  }
  const paths = ["ai/skills/one/SKILL.md"];
  const missing = repoSuites(f.main, "run", paths, { ...baseEnv, PATH: bin });
  assert.equal(missing.status, 0, missing.output);
  assert.match(missing.output, /^SKIPPED ai\/skills\/one\/skill\.test\.mjs: node is not on PATH$/m);
  symlinkSync(execPath, join(bin, "node"));
  assert.match(repoSuites(f.main, "run", paths, { ...baseEnv, PATH: bin }).output, /^PASSED ai\/skills\/one\/skill\.test\.mjs$/m);
});

test("session checks only the files it is given that still differ from HEAD", () => {
  const f = fixture("mine", "theirs");
  writeFileSync(f.skill("theirs"), "bad\n");
  const none = repoSuites(f.main, "session", []);
  assert.deepEqual([none.status, none.output], [0, ""], "another session's change selects nothing");
  assert.doesNotMatch(repoSuites(f.main, "session", [f.skill("mine")]).output, /PASSED/, "an unchanged file selects nothing");

  writeFileSync(f.skill("mine"), "bad\n");
  const failed = repoSuites(f.main, "session", [f.skill("mine")]);
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /mine says good/);
  assert.doesNotMatch(failed.output, /theirs/);

  const notes = join(dirname(f.skill("mine")), "notes.md");
  writeFileSync(f.skill("mine"), "good\n");
  writeFileSync(notes, "new\n");
  const passed = repoSuites(f.main, "session", [notes]);
  assert.equal(passed.status, 0, passed.output);
  assert.match(passed.output, /^PASSED .*mine/);
});

test("session reports overlap with staged or untracked changes only for shared suites", () => {
  const f = fixture("mine", "other");
  writeFileSync(f.skill("mine"), "bad\n");
  const notes = join(dirname(f.skill("mine")), "notes.md");
  writeFileSync(notes, "new\n");
  writeFileSync(f.skill("other"), "bad\n");
  for (const staged of [false, true]) {
    if (staged) f.git(f.main, "add", "ai/skills/mine/notes.md");
    const failed = repoSuites(f.main, "session", [f.skill("mine")]);
    assert.equal(failed.status, 1);
    assert.match(failed.output, /SHARED .*mine\/skill\.test\.mjs/);
    assert.doesNotMatch(failed.output, /other\/skill/);
    const own = repoSuites(f.main, "session", [f.skill("mine"), notes]);
    assert.doesNotMatch(own.output, /SHARED/);
  }
});

test("session runs a linked worktree's suites on that worktree", () => {
  const f = fixture("one");
  const linked = join(f.root, "linked");
  f.git(f.main, "worktree", "add", "-q", linked);
  writeFileSync(f.skill("one", linked), "bad\n");
  const failed = repoSuites(f.main, "session", [f.skill("one", linked)]);
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /one says good/);
  assert.equal(repoSuites(f.main, "session", [f.skill("one")]).status, 0);
});

test("session follows a deleted file and ignores another repository", () => {
  const f = fixture("one");
  const other = fixture("one");
  writeFileSync(other.skill("one"), "bad\n");
  assert.deepEqual(repoSuites(f.main, "session", [other.skill("one")]), { status: 0, output: "" });
  rmSync(f.skill("one"));
  assert.equal(repoSuites(f.main, "session", [f.skill("one")]).status, 1);
  rmSync(dirname(f.skill("one")), { recursive: true });
  assert.doesNotMatch(repoSuites(f.main, "session", [f.skill("one")]).output, /skill\.test\.mjs/, "a test deleted with its folder is gone");
});

test("session tests a file whose state git cannot tell", () => {
  const f = fixture("one");
  writeFileSync(f.skill("one"), "bad\n");
  writeFileSync(join(f.main, ".git/index"), "not an index\n");
  const failed = repoSuites(f.main, "session", [f.skill("one")]);
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /one says good/);
});

test("run fails when it cannot list the suites", { skip: isWindows && "Git's own sort comes first on PATH" }, () => {
  const f = fixture("one");
  const bin = join(f.root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "sort"), "#!/bin/sh\nexit 2\n");
  chmodSync(join(bin, "sort"), 0o755);
  const env = { ...baseEnv, PATH: `${bin}:${baseEnv.PATH}` };
  const failed = repoSuites(f.main, "run", ["ai/skills/one/SKILL.md"], env);
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /^FAILED /m);
});
