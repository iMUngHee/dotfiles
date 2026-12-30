import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { env as processEnv } from "node:process";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const repo = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

// Do not inherit the repository a calling Git hook selected, nor the variables
// by which pre-commit knows an agent's commit.
const baseEnv = { ...processEnv };
for (const key of ["CLAUDECODE", "CODEX_THREAD_ID"]) delete baseEnv[key];
for (const key of execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n")) delete baseEnv[key];

// A repository with the real git hooks and stand-ins for the two scripts
// post-merge calls. Each stand-in logs the checkout it ran from.
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "git-hooks-"));
  roots.push(root);
  const main = join(root, "main");
  const log = join(root, "calls.log");
  const script = (path, body) => {
    mkdirSync(dirname(join(main, path)), { recursive: true });
    writeFileSync(join(main, path), `#!/bin/bash\n${body}\n`);
    chmodSync(join(main, path), 0o755);
  };
  mkdirSync(join(main, "githooks"), { recursive: true });
  for (const hook of ["post-merge", "post-rewrite"]) {
    copyFileSync(join(repo, "githooks", hook), join(main, "githooks", hook));
    chmodSync(join(main, "githooks", hook), 0o755);
  }
  script("ai/scripts/bootstrap.sh", 'echo "deploy" >> "$CALLS"; exit "${DEPLOY_EXIT:-0}"');
  script("ai/scripts/vendor.sh", `case "$1" in
check) printf 'NAME KIND REF INSTALLED STATE\\narchify release latest 1 %s\\n' "\${VENDOR_STATE:-update}"; exit "\${CHECK_EXIT:-0}" ;;
sync) echo "vendor \${*:2}" >> "$CALLS"; exit "\${SYNC_EXIT:-0}" ;;
esac`);
  const run = (cwd, args, extra = {}) => {
    const result = spawnSync("git", args, { cwd, env: { ...baseEnv, CALLS: log, ...extra }, encoding: "utf8" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout + result.stderr;
  };
  const commit = (cwd, path, text) => {
    writeFileSync(join(cwd, path), text);
    run(cwd, ["add", path]);
    run(cwd, ["commit", "-qm", `change ${path}`]);
  };
  run(main, ["init", "-q", "-b", "main"]);
  for (const [key, value] of [["user.email", "fixture@example.com"], ["user.name", "Fixture"]]) run(main, ["config", key, value]);
  run(main, ["add", "-A"]);
  run(main, ["commit", "-qm", "base"]);
  // `next` changes a deployed tier; `topic` is behind it with a commit of its own.
  run(main, ["branch", "topic"]);
  run(main, ["switch", "-qc", "next"]);
  commit(main, "ai/rule.md", "next\n");
  run(main, ["switch", "-q", "main"]);
  // The absolute path bootstrap.sh registers, shared by every worktree.
  run(main, ["config", "core.hooksPath", join(main, "githooks")]);
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8") : "");
  return { root, main, run, commit, calls };
}

test("a merge and a rebase in the main checkout deploy it and sync vendored code", () => {
  const merged = fixture();
  merged.run(merged.main, ["merge", "-q", "next"]);
  assert.equal(merged.calls(), "deploy\nvendor archify\n");

  const rebased = fixture();
  rebased.commit(rebased.main, "note.txt", "local\n");
  rebased.run(rebased.main, ["rebase", "-q", "next"]);
  assert.equal(rebased.calls(), "deploy\nvendor archify\n");
});

for (const command of ["merge", "rebase"]) {
  test(`a ${command} in a linked worktree deploys nothing`, () => {
    const f = fixture();
    const linked = join(f.root, "linked");
    f.run(f.main, ["worktree", "add", "-q", linked, "topic"]);
    f.commit(linked, "note.txt", "local\n");
    const output = f.run(linked, command === "merge" ? ["merge", "--no-edit", "next"] : ["rebase", "next"]);
    assert.equal(f.calls(), "");
    assert.match(output, /linked worktree/);
    assert.equal(readFileSync(join(linked, "ai/rule.md"), "utf8"), "next\n", `the ${command} itself finished`);
  });
}

for (const [label, env, expected] of [
  ["both succeed", {}, ["deploy ok", "vendor ok"]],
  ["vendored code is current", { VENDOR_STATE: "ok" }, ["deploy ok", "vendor ok"]],
  ["only the deploy fails", { DEPLOY_EXIT: "3" }, ["deploy FAILED (exit 3)", "vendor ok"]],
  ["only the vendor sync fails", { SYNC_EXIT: "1" }, ["deploy ok", "vendor FAILED (exit 1)"]],
  ["only the vendor check fails", { CHECK_EXIT: "2" }, ["deploy ok", "vendor FAILED (exit 2)"]],
  ["an upstream does not answer", { VENDOR_STATE: "missing, unreachable" }, ["deploy ok", "vendor INCOMPLETE"]],
]) {
  test(`post-merge reports the deploy and vendored code separately when ${label}`, () => {
    const f = fixture();
    const output = f.run(f.main, ["merge", "next"], env);
    const results = output.split("\n").filter((line) => /^\[post-merge\] (deploy|vendor) (ok|FAILED|INCOMPLETE)/.test(line));
    assert.deepEqual(results.map((line) => line.replace("[post-merge] ", "").replace(/:.*/, "")), expected, output);
  });
}

// ── pre-commit ─────────────────────────────────────────────────────────────────

// A linked worktree with one skill, whose test passes while SKILL.md says "good".
function commitFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pre-commit-")));
  roots.push(root);
  const main = join(root, "main");
  const linked = join(root, "linked");
  const scratch = join(root, "tmp");
  const skillDir = join(main, "ai/skills/demo");
  for (const dir of ["githooks", "ai/lib", "ai/scripts", "codex/scripts"]) mkdirSync(join(main, dir), { recursive: true });
  for (const dir of [skillDir, scratch]) mkdirSync(dir, { recursive: true });
  for (const path of ["githooks/pre-commit", "ai/lib/repo-suites.sh", "codex/scripts/pre-commit-sensitive-scan.sh"]) {
    copyFileSync(join(repo, path), join(main, path));
    chmodSync(join(main, path), 0o755);
  }
  writeFileSync(join(main, "ai/scripts/sync-back.sh"), "#!/bin/bash\n");
  chmodSync(join(main, "ai/scripts/sync-back.sh"), 0o755);
  writeFileSync(join(skillDir, "SKILL.md"), "good\n");
  writeFileSync(join(skillDir, "skill.test.mjs"), `import assert from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
test("the skill says good", () => assert.equal(readFileSync(new URL("SKILL.md", import.meta.url), "utf8").split("\\n")[0], "good"));
`);
  const git = (args, extra = {}) => spawnSync("git", args, { cwd: existsSync(linked) ? linked : main, env: { ...baseEnv, TMPDIR: scratch, ...extra }, encoding: "utf8" });
  const run = (...args) => {
    const result = git(args);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout.trim();
  };
  run("init", "-q", "-b", "main");
  run("config", "user.email", "fixture@example.com");
  run("config", "user.name", "Fixture");
  run("add", "-A");
  run("commit", "-qm", "base");
  run("config", "core.hooksPath", join(main, "githooks"));
  run("worktree", "add", "-q", linked);
  const skill = join(linked, "ai/skills/demo/SKILL.md");
  // Commits what is staged and checks that nothing but HEAD may have moved.
  const commit = (extra) => {
    const [index, head] = [run("write-tree"), run("rev-parse", "HEAD")];
    const result = git(["commit", "-qm", "change"], extra);
    assert.equal(run("write-tree"), index, "the index is as it was");
    assert.equal(run("worktree", "list", "--porcelain").match(/^worktree /gm).length, 2, "no worktree is left");
    assert.deepEqual(readdirSync(scratch), [], "no scratch folder is left");
    return { status: result.status, output: result.stdout + result.stderr, committed: run("rev-parse", "HEAD") !== head };
  };
  return { skill, run, commit };
}

for (const agent of [{ CLAUDECODE: "1" }, { CODEX_THREAD_ID: "019b" }]) {
  const name = Object.keys(agent)[0];

  test(`an agent's commit (${name}) runs the suites of the staged files and goes through`, () => {
    const f = commitFixture();
    writeFileSync(f.skill, "good\nand more\n");
    f.run("add", "-A");
    const result = f.commit(agent);
    assert.deepEqual([result.status, result.committed], [0, true], result.output);
    assert.match(result.output, /PASSED ai\/skills\/demo\/skill\.test\.mjs/);
  });

  test(`an agent's commit (${name}) is refused for what is staged, not for what is on disk`, () => {
    const f = commitFixture();
    writeFileSync(f.skill, "bad\n");
    f.run("add", "-A");
    writeFileSync(f.skill, "good\n");
    const refused = f.commit(agent);
    assert.equal(refused.committed, false);
    assert.notEqual(refused.status, 0);
    assert.match(refused.output, /FAILED ai\/skills\/demo\/skill\.test\.mjs/);
    assert.match(refused.output, /the skill says good/);

    f.run("add", "-A");
    writeFileSync(f.skill, "good\nstaged\n");
    f.run("add", "-A");
    writeFileSync(f.skill, "bad\n");
    assert.equal(f.commit(agent).committed, true, "an unstaged edit does not stop it");
  });
}

test("an agent's commit runs a staged test that is missing on disk", () => {
  const f = commitFixture();
  writeFileSync(f.skill, "bad\n");
  f.run("add", "-A");
  rmSync(join(dirname(f.skill), "skill.test.mjs"));
  const refused = f.commit({ CLAUDECODE: "1" });
  assert.equal(refused.committed, false);
  assert.match(refused.output, /FAILED ai\/skills\/demo\/skill\.test\.mjs/);
});

test("an agent's commit is refused when it holds a secret", () => {
  const f = commitFixture();
  writeFileSync(f.skill, `good\n${["ghp", "a1B2".repeat(9)].join("_")}\n`);
  f.run("add", "-A");
  const refused = f.commit({ CLAUDECODE: "1" });
  assert.equal(refused.committed, false, refused.output);
  assert.match(refused.output, /^FAIL SensitiveInfo: ai\/skills\/demo\/SKILL\.md/m);
  assert.equal(f.commit().committed, true, "a person's commit is left to them");
});

test("an agent's commit is refused when a suite could not run", () => {
  const f = commitFixture();
  const roadmap = join(dirname(f.skill), "../pm-roadmap");
  mkdirSync(roadmap);
  writeFileSync(join(roadmap, "notes.md"), "its packages are not installed\n");
  f.run("add", "-A");
  const refused = f.commit({ CLAUDECODE: "1" });
  assert.equal(refused.committed, false, refused.output);
  assert.match(refused.output, /^SKIPPED npm:ai\/skills\/pm-roadmap: /m);
  assert.match(refused.output, /refused: a suite failed or could not run/);
});

test("a commit in a worktree of an older branch runs neither its sync-back nor a suite", () => {
  const f = commitFixture();
  const root = join(dirname(f.skill), "../../..");
  f.run("rm", "-q", "ai/lib/repo-suites.sh");
  f.run("commit", "-q", "--no-verify", "-m", "as the older branch has it");
  // The older sync-back knew no --check and rewrote the working copy.
  writeFileSync(join(root, "ai/scripts/sync-back.sh"), "#!/bin/bash\necho rewritten > settings.json\n");
  writeFileSync(f.skill, "bad\n");
  f.run("add", "-A");
  assert.equal(f.commit({ CLAUDECODE: "1" }).committed, true);
  assert.equal(existsSync(join(root, "settings.json")), false);
});

test("an agent's commit is refused while the suite runner is missing on disk", () => {
  const f = commitFixture();
  writeFileSync(f.skill, "bad\n");
  f.run("add", "-A");
  rmSync(join(dirname(f.skill), "../../lib/repo-suites.sh"));
  assert.equal(f.commit({ CLAUDECODE: "1" }).committed, false);
});

test("a person's commit is not tested", () => {
  const f = commitFixture();
  writeFileSync(f.skill, "bad\n");
  f.run("add", "-A");
  const result = f.commit();
  assert.equal(result.committed, true, result.output);
  assert.doesNotMatch(result.output, /demo/);
});
