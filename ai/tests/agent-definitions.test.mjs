// The agent files hold commands a model copies verbatim, so these tests take them out of
// the Markdown and run them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, constants, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const repo = join(import.meta.dirname, "../..");
const verifier = await readFile(join(repo, "claude", "agents", "pre-commit-verifier.md"), "utf8");

test("the scan that the pre-commit agent runs exists", async () => {
  const [, script] = verifier.match(/`~\/\.config\/([^`]+\.sh)`/);
  await access(join(repo, script), constants.X_OK);
});

test("the pre-commit agent's last-commit fallback leaves out uncommitted edits", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "agent-definitions-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  await writeFile(join(root, "older.txt"), "older\n");
  git("add", ".");
  git("commit", "-qm", "first");

  const lines = verifier.split("\n");
  const names = lines[lines.findIndex((l) => l.startsWith("# 3. Fallback")) + 1];
  const run = () => execFileSync("bash", ["-c", names], { cwd: root, encoding: "utf8" }).trim();
  assert.equal(run(), "older.txt", "a repository with a single commit");

  await writeFile(join(root, "committed.txt"), "committed\n");
  git("add", ".");
  git("commit", "-qm", "second");
  await writeFile(join(root, "older.txt"), "edited but not committed\n");
  assert.equal(run(), "committed.txt");

  git("checkout", "-q", "older.txt");
  git("checkout", "-qb", "side", "HEAD~1");
  await writeFile(join(root, "side.txt"), "side\n");
  git("add", ".");
  git("commit", "-qm", "side");
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "merge side", "side");
  assert.equal(run(), "side.txt", "a merge shows what it brought in");
});

for (const agent of ["reviewer", "verifier"]) {
  test(`the ${agent} agent is read-only and self-contained`, async () => {
    const source = await readFile(join(repo, "claude", "agents", `${agent}.md`), "utf8");
    assert.match(source, /^tools: Read, Grep, Glob, Bash$/m);
    assert.doesNotMatch(source, /^skills:/m);
    assert.match(source, /read-only/);
  });
}
