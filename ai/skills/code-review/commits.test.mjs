// code-review and pr-body both list a branch's own commits before reading them. This runs
// the commands each skill gives for that step against a branch with a merged feature branch,
// conflict resolutions and a sync merge from base.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const skills = dirname(dirname(fileURLToPath(import.meta.url)));

function listingCommands(skill) {
  const text = readFileSync(join(skills, skill, "SKILL.md"), "utf8");
  const section = text.match(/### \d+\. Identify unique commits\n([\s\S]*?)(?=\n### )/)[1];
  const lines = section.match(/```bash\n([\s\S]*?)```/)[1].trim().split("\n");
  return {
    list: lines.filter((l) => !l.includes("<merge>")).join("\n"),
    merge: lines.find((l) => l.includes("<merge>")) ?? "git show <merge>",
  };
}

let root;
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (name, text) => writeFileSync(join(root, name), text);
function commit(subject, files) {
  for (const [name, text] of Object.entries(files)) write(name, text);
  git("add", ".");
  git("commit", "-qm", subject);
}
function mergeResolving(branch, subject, files) {
  const merge = spawnSync("git", ["merge", "--no-ff", "-m", subject, branch], { cwd: root });
  assert.equal(merge.status, 1, "the fixture needs a conflict");
  commit(subject, files);
}
function shell(command) {
  const run = spawnSync("bash", ["-c", command], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, `${command}\n${run.stderr}`);
  return run.stdout;
}

before(() => {
  root = mkdtempSync(join(tmpdir(), "unique-commits-"));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  commit("base", { "a.txt": "a\n", "b.txt": "b\n" });

  git("checkout", "-qb", "feature");
  commit("feature one", { "feature.txt": "feature\n" });
  commit("feature two", { "a.txt": "a from feature\n", "b.txt": "b from feature\n" });

  git("checkout", "-qb", "work", "main");
  commit("own work", { "a.txt": "a from work\n", "b.txt": "b from work\n" });
  // a.txt is resolved with new text; b.txt drops the feature's side.
  mergeResolving("feature", "merge feature", { "a.txt": "a written while merging\n", "b.txt": "b from work\n" });

  // The remote base moves on and is merged; the local base branch stays behind.
  git("checkout", "-q", "--detach", "main");
  commit("someone else's change on base", { "other.txt": "text from base\n" });
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-q", "work");
  git("merge", "-q", "--no-ff", "-m", "sync base", "origin/main");
});
after(() => rmSync(root, { recursive: true, force: true }));

for (const skill of ["code-review", "pr-body"]) {
  describe(skill, () => {
    const { list, merge } = listingCommands(skill);
    const listed = () => shell(list.replaceAll("<base>", "main"));
    const mergeText = () => git("log", "--merges", "--format=%h", "main..HEAD").split("\n")
      .map((sha) => shell(merge.replaceAll("<merge>", sha))).join("\n");

    test("lists the commits of a merged feature branch one by one", () => {
      for (const subject of ["own work", "feature one", "feature two"]) {
        assert.match(listed(), new RegExp(`^\\w+ ${subject}$`, "m"));
      }
    });
    test("lists both merges, so their resolutions are looked at", () => {
      for (const subject of ["merge feature", "sync base"]) {
        assert.match(listed(), new RegExp(`^\\w+ ${subject}$`, "m"));
      }
    });
    test("leaves out commits that a sync merge brought from base", () => {
      assert.doesNotMatch(listed(), /someone else's change/);
    });
    test("shows text written while merging, and nothing from base", () => {
      assert.match(mergeText(), /^[+ ]*\+a written while merging$/m);
      assert.doesNotMatch(mergeText(), /text from base/);
    });
    test("shows a conflict resolved by dropping one side", () => {
      assert.match(mergeText(), /^-b from feature$/m);
    });
  });
}
