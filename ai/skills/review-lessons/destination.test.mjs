// The lessons file holds internal PR numbers and reviewer names, so the skill may write it
// only where Git ignores it. This runs the skill's own check against each kind of checkout.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const skill = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "SKILL.md"), "utf8");
const check = [...skill.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]).find((block) => block.includes("check-ignore"));

let base;
let repo;
let count = 0;
const git = (...args) => execFileSync("git", args, { cwd: repo, stdio: ["ignore", "pipe", "pipe"] });
const allowed = (cwd) => spawnSync("bash", ["-c", check], { cwd, encoding: "utf8" });

before(() => { base = mkdtempSync(join(tmpdir(), "lessons-destination-")); });
after(() => rmSync(base, { recursive: true, force: true }));
beforeEach(() => {
  repo = join(base, `repo-${count++}`);
  mkdirSync(join(repo, ".agents"), { recursive: true });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("commit", "-q", "--allow-empty", "-m", "base");
});
const ignore = () => writeFileSync(join(repo, ".gitignore"), ".agents/\n");

describe("the lessons file is written only where Git ignores it", () => {
  test("an ignored path is allowed", () => {
    ignore();
    assert.equal(allowed(repo).status, 0);
  });

  test("a worktree is judged by its main checkout", () => {
    ignore();
    git("worktree", "add", "-q", join(base, "ignored-worktree"), "-b", "side");
    assert.equal(allowed(join(base, "ignored-worktree")).status, 0);
  });

  test("a path that is not ignored is refused", () => {
    const run = allowed(repo);
    assert.notEqual(run.status, 0);
    assert.match(run.stdout, /^not saved: /m);
  });

  test("a tracked file is refused even when a rule ignores it", () => {
    writeFileSync(join(repo, ".agents", "review-lessons.md"), "# Review lessons\n");
    git("add", ".agents/review-lessons.md");
    ignore();
    assert.notEqual(allowed(repo).status, 0);
  });

  test("a Git error is refused", () => {
    ignore();
    writeFileSync(join(repo, ".git", "index"), "not an index");
    const run = allowed(repo);
    assert.notEqual(run.status, 0);
    assert.match(run.stdout, /^not saved: /m);
  });
});
