// pr-body edits a PR in place from the commits of the local checkout. This runs the skill's own
// commands for reading the PR and for re-reading it before the write, with recorded responses.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const skill = readFileSync(join(here, "SKILL.md"), "utf8");
const step = (n) => skill.match(new RegExp(`\n### ${n}\\. [\\s\\S]*?(?=\n### |\n## )`))[0];
const commands = (text, needle) =>
  [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]).find((block) => block.includes(needle)) ?? "false";
const readCommand = commands(step(2), "gh api");
const recheckCommand = commands(step(6), "gh api");

const url = "https://git.example.com/acme/shop/pull/12";
const body = "## Changes\n\n<!-- pr-body:change-summary:start -->\n- old\n<!-- pr-body:change-summary:end -->\n\n## Issue\n\nACME";
let dir;
let head;

before(() => {
  dir = mkdtempSync(join(tmpdir(), "read-pr-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q", "-b", "topic");
  git("-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-q", "--allow-empty", "-m", "work");
  head = git("rev-parse", "HEAD");
});
after(() => rmSync(dir, { recursive: true, force: true }));

const response = (changes = {}) => ({
  html_url: url,
  number: 12,
  body,
  head: { sha: head, label: "acme:topic" },
  base: { ref: "develop", repo: { html_url: "https://git.example.com/acme/shop" } },
  ...changes,
});

// `gh` is a shell function that prints the recorded response.
function run(command, pr, saved = "") {
  writeFileSync(join(dir, "response.json"), JSON.stringify(pr));
  const script = command
    .replaceAll("~/.config/ai/skills/pr-body", here)
    .replaceAll("<PR URL>", url)
    .replaceAll("<host>", "git.example.com")
    .replaceAll("<owner>", "acme")
    .replaceAll("<repo>", "shop")
    .replaceAll("<pullNumber>", "12")
    .replaceAll("<directory>", saved);
  return spawnSync("bash", ["-c", `export TMPDIR="$PWD"\ngh() { cat response.json; }\n${script}`], { cwd: dir, encoding: "utf8" });
}
const savedDirectory = (out) => out.match(/(\/\S+)\/body\.md/)[1];

const options = { skip: process.platform === "win32" && "the commands hold native paths that bash would unescape" };

describe("reading the PR", options, () => {
  test("the raw body is saved unchanged and the base is printed", () => {
    const read = run(readCommand, response());
    assert.equal(read.status, 0, read.stderr);
    assert.equal(readFileSync(join(savedDirectory(read.stdout), "body.md"), "utf8"), body);
    assert.match(read.stdout, /develop/);
  });

  test("a PR from a fork names the repository that owns the base", () => {
    const read = run(readCommand, response({ head: { sha: head, label: "someone:topic" } }));
    assert.equal(read.status, 0, read.stderr);
    assert.match(read.stdout, /https:\/\/git\.example\.com\/acme\/shop/);
  });

  test("a PR without a body gives an empty file", () => {
    const read = run(readCommand, response({ body: null }));
    assert.equal(read.status, 0, read.stderr);
    assert.equal(readFileSync(join(savedDirectory(read.stdout), "body.md"), "utf8"), "");
  });

  test("a checkout that is not at the PR's head stops, with the body and base for a preview", () => {
    const read = run(readCommand, response({ head: { sha: "0".repeat(40), label: "acme:topic" } }));
    assert.notEqual(read.status, 0);
    assert.match(read.stderr, /this checkout is at/);
    assert.match(read.stdout, /develop/);
    assert.equal(readFileSync(join(savedDirectory(read.stdout), "body.md"), "utf8"), body);
  });

  for (const [what, changes] of [
    ["the response is from another host", { html_url: "https://github.com/acme/shop/pull/12" }],
    ["the response is for another repository", { html_url: "https://git.example.com/other/shop/pull/12" }],
    ["the response is for another PR", { html_url: "https://git.example.com/acme/shop/pull/13", number: 13 }],
  ]) {
    test(`stops when ${what}`, () => {
      const read = run(readCommand, response(changes));
      assert.notEqual(read.status, 0);
      assert.equal(read.stdout, "");
    });
  }
});

describe("reading it again before the write", options, () => {
  const recheck = (changes) => {
    const read = run(readCommand, response());
    return run(recheckCommand, response(changes), savedDirectory(read.stdout));
  };

  test("an unchanged PR may be written", () => {
    const again = recheck({});
    assert.equal(again.status, 0, again.stderr);
  });

  test("a body the owner edited meanwhile stops the write", () => {
    assert.notEqual(recheck({ body: `${body} edited` }).status, 0);
  });

  test("a head pushed meanwhile stops the write", () => {
    assert.notEqual(recheck({ head: { sha: "1".repeat(40), label: "acme:topic" } }).status, 0);
  });
});
