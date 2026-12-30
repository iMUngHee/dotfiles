// The agent files hold patterns and commands a model copies verbatim, so these tests take
// them out of the Markdown and run them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repo = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const verifier = await readFile(join(repo, "claude", "agents", "pre-commit-verifier.md"), "utf8");

function patternAfter(label) {
  const line = verifier.split("\n").find((l) => l.includes(label));
  assert.ok(line, `no line with "${label}"`);
  return new RegExp(line.slice(line.indexOf(label)).match(/`([^`]+)`/)[1]);
}

test("the pre-commit agent's key pattern finds every sk- key format and no ordinary name", () => {
  const pattern = patternAfter("OpenAI");
  const body = "A1b2C3d4E5f6G7h8I9j0K1l2";
  // Joined here so that no scanner reads this file as holding a key.
  for (const prefix of ["sk-", "sk-ant-api03-", "sk-proj-"]) {
    assert.match(`const key = "${prefix}${body}"`, pattern, prefix);
    assert.match(prefix + body, pattern, `${prefix} at the start of a line`);
  }
  for (const name of ["task-management-dashboard-v2", "risk-assessment-framework-2027", "sk-short"]) {
    assert.doesNotMatch(`see ${name} for details`, pattern, name);
  }
});

test("the pre-commit agent's assignment pattern skips arrow functions and comparisons", () => {
  const pattern = patternAfter("Assignment in condition");
  for (const code of ["if (a = b) {", "if (user.id = other.id) {"]) assert.match(code, pattern, code);
  for (const code of [
    "if (xs.some(x => x.ok)) {",
    "if (a == b) {",
    "if (a === b) {",
    "if (a !== b) {",
    "if (a <= b && c >= d) {",
  ]) assert.doesNotMatch(code, pattern, code);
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
