// A collection that silently misses a page reads as "no feedback". This runs the skill's own
// fetch command against a stand-in `gh` that pages like the real API.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fetchCommand = readFileSync(join(here, "SKILL.md"), "utf8")
  .match(/## 3\. Fetch[\s\S]*?```bash\n([\s\S]*?)```/)[1]
  .replaceAll("~/.config/ai/skills/review-lessons", here);

// Answers `repo view`, `pr list` and `api graphql` from scenario.json beside it. A connection
// returns the number of nodes the query asks for, and a cursor is the index of the next node.
const standIn = `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const scenario = JSON.parse(readFileSync(join(__dirname, "scenario.json"), "utf8"));
const args = process.argv.slice(2);
appendFileSync(join(__dirname, "calls.log"), JSON.stringify(args) + "\\n");
const print = (value) => process.stdout.write(JSON.stringify(value));
const stop = (reason) => { process.stderr.write(reason + "\\n"); process.exit(1); };
const field = (name) => args.find((arg) => arg.startsWith(name + "="))?.slice(name.length + 1);
const person = { login: "reviewer", __typename: "User" };
const total = scenario.nodes;

function connection(label, query, name, from) {
  const size = Number(query.match(new RegExp(name + "\\\\(first: ?(\\\\d+)"))[1]);
  const nodes = [];
  for (let i = from; i < Math.min(from + size, total); i++) {
    const node = { author: person, path: "a.js", body: label + " " + i + " end", state: "COMMENTED" };
    if (name === "reviewThreads") {
      const inner = query.slice(query.indexOf("reviewThreads"));
      Object.assign(node, { id: "thread-" + i, isResolved: true });
      // Only the first thread has replies past the first page.
      node.comments = i === 0 ? connection("reply", inner, "comments", 0)
        : { nodes: [{ author: person, path: "a.js", body: label + " " + i + " end" }], pageInfo: { hasNextPage: false, endCursor: null } };
    }
    nodes.push(node);
  }
  const next = from + size;
  return { nodes, pageInfo: { hasNextPage: next < total, endCursor: String(next) } };
}

if (args[0] === "repo") print({ url: "https://git.example.com/acme/shop", owner: { login: "acme" }, name: "shop" });
else if (args[0] === "pr") {
  if (scenario.fail === "list") stop("HTTP 502");
  print(scenario.numbers.map((number) => ({ number })));
} else {
  const query = field("query");
  const id = field("id");
  if (id === undefined) {
    const last = query.slice(query.lastIndexOf("reviews("));
    const pull = (number) => ({
      id: "pull-" + number, number, title: "t", createdAt: "2026-01-01T00:00:00Z",
      reviewThreads: connection("thread", query, "reviewThreads", 0),
      reviews: connection("review", query, "reviews", 0),
      comments: connection("conversation", last, "comments", 0),
    });
    print({ data: { viewer: { login: "me" }, repository: Object.fromEntries(scenario.numbers.map((n) => ["p" + n, pull(n)])) } });
  } else if (scenario.fail === "page") stop("HTTP 502");
  else if (scenario.fail === "gone") print({ data: { node: null } });
  else {
    const name = query.match(/(reviewThreads|reviews|comments)\\(/)[1];
    const label = name === "reviewThreads" ? "thread" : name === "reviews" ? "review" : id.startsWith("thread-") ? "reply" : "conversation";
    print({ data: { node: { [name]: connection(label, query, name, Number(field("after"))) } } });
  }
}
`;

let base;
let count = 0;
before(() => { base = mkdtempSync(join(tmpdir(), "collect-lessons-")); });
after(() => rmSync(base, { recursive: true, force: true }));

function collect(scenario) {
  const dir = join(base, `run-${count++}`);
  mkdirSync(dir);
  writeFileSync(join(dir, "scenario.json"), JSON.stringify(scenario));
  writeFileSync(join(dir, "gh"), standIn);
  chmodSync(join(dir, "gh"), 0o755);
  const run = spawnSync("bash", ["-c", fetchCommand], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, TMPDIR: dir },
  });
  const out = run.stdout.trim();
  const calls = readFileSync(join(dir, "calls.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  return { ...run, out, calls, text: existsSync(out) ? readFileSync(out, "utf8") : out };
}

describe("a collection is complete or it fails", { skip: process.platform === "win32" && "the stand-in gh is a script" }, () => {
  test("no pull requests is an empty result, without a query", () => {
    const run = collect({ numbers: [], nodes: 0 });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.text).pullRequests, []);
    assert.deepEqual(run.calls.filter((args) => args.includes("graphql")), []);
  });

  test("it asks the repository's own host for the user's own latest PRs", () => {
    const run = collect({ numbers: [12], nodes: 60 });
    const list = run.calls.find((args) => args[0] === "pr");
    for (const [flag, value] of [["--repo", "git.example.com/acme/shop"], ["--author", "@me"], ["--state", "all"], ["--limit", "40"]]) {
      assert.equal(list[list.indexOf(flag) + 1], value, flag);
    }
    const queries = run.calls.filter((args) => args[0] === "api");
    assert.ok(queries.length > 1, "the fixture needs a second page");
    for (const args of queries) assert.equal(args[args.indexOf("--hostname") + 1], "git.example.com");
    assert.equal(JSON.parse(run.text).pullRequests[0].reviewThreads[0].isResolved, true);
  });

  test("the eleventh reply of a thread is collected", () => {
    const run = collect({ numbers: [12], nodes: 11 });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(run.text.includes("reply 10 end"), "the thread ends before its eleventh reply");
  });

  for (const kind of ["thread", "reply", "review", "conversation"]) {
    test(`every page of a long ${kind} list is collected once`, () => {
      const run = collect({ numbers: [12, 9], nodes: 230 });
      assert.equal(run.status, 0, run.stderr);
      const seen = new Map();
      for (const [, n] of run.text.matchAll(new RegExp(`"${kind} (\\d+) end"`, "g"))) seen.set(n, (seen.get(n) ?? 0) + 1);
      // The replies of thread 0 stand in for its own text.
      const first = kind === "thread" ? 1 : 0;
      for (let i = first; i < 230; i++) assert.equal(seen.get(String(i)), 2, `${kind} ${i}`);
    });
  }

  for (const [fail, what] of [["list", "the pull request list"], ["page", "a later page"], ["gone", "a node that disappeared"]]) {
    test(`a failure in ${what} gives no result`, () => {
      const run = collect({ numbers: [12], nodes: 230, fail });
      assert.notEqual(run.status, 0);
      assert.equal(run.out, "");
      assert.notEqual(run.stderr.trim(), "");
    });
  }
});
