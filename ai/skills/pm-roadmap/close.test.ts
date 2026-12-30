// `close` and `drop` end an item that has no plan; an item with one ends together with it.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { runCli } from "./pm-roadmap.ts";
import { initRepo, reservePlan } from "./test-repo.ts";

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "close-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initRepo(root);
  const pm = async (...args: string[]) => runCli(root, args).catch((error: Error) => ({ out: error.message, code: 1 }));
  await pm("task", "create", "TKA");
  const read = (path: string) => readFile(join(root, path), "utf8");
  return { root, pm, read, backlog: ".agents/tasks/TKA/backlog.md", closed: ".agents/tasks/TKA/closed.md" };
}

test("an item with a plan is closed only by complete", async (t) => {
  const { root, pm, read, backlog, closed } = await fixture(t);
  const { plan } = await reservePlan(root, "linked");
  assert.equal((await pm("persist", "TKA", "linked", plan)).code, 0);
  assert.equal((await pm("approve", "TKA", "linked")).code, 0);
  const files = () => Promise.all([plan, backlog, closed].map(read));
  const before = await files();
  for (const args of [
    ["drop", "TKA", "linked", "--reason", "x"],
    ["close", "TKA", "linked", "--status", "dropped", "--reason", "x"],
    ["close", "TKA", "linked", "--status", "done", "--reason", "x"],
    ["close", "TKA", "linked", "--status", "dropped", "--plan", "-", "--reason", "x"],
    ["close", "TKA", "linked", "--status", "done", "--plan", ".agents/plans/other.md"],
  ]) {
    const refused = await pm(...args);
    assert.equal(refused.code, 1, args.join(" "));
    assert.match(refused.out, /complete/, `${args.join(" ")} names the command that closes both`);
    assert.deepEqual(await files(), before, `${args.join(" ")} wrote nothing`);
  }
  assert.equal((await pm("complete", "TKA", "linked", "--plan", plan, "--status", "done")).code, 0);
  assert.equal((await pm("validate")).code, 0);
});

test("work finished without a plan is recorded as done with what was done", async (t) => {
  const { pm, read, backlog, closed } = await fixture(t);
  assert.equal((await pm("add", "small", "Small fix", "--task", "TKA")).code, 0);
  const before = await read(backlog);
  const unexplained = await pm("close", "TKA", "small", "--status", "done");
  assert.equal(unexplained.code, 1);
  assert.match(unexplained.out, /--reason/);
  assert.equal(await read(backlog), before);

  assert.equal((await pm("close", "TKA", "small", "--status", "done", "--reason", "Fixed the typo")).code, 0);
  assert.match(await read(closed), /\*\*small\*\* — Small fix\n  - Status: done\n  - Plan: -\n  - Reason: Fixed the typo\n/);
  assert.match((await pm("recent")).out, /\[done\] TKA\/small — Small fix \(Fixed the typo\)/);
  assert.equal((await pm("validate")).code, 0);
});

test("validate reports a closed item that lacks its plan's end or its reason", async (t) => {
  const { root, pm, read, closed } = await fixture(t);
  const { plan } = await reservePlan(root, "linked");
  await pm("persist", "TKA", "linked", plan);
  const linked = await read(".agents/tasks/TKA/backlog.md");
  await writeFile(join(root, ".agents/tasks/TKA/backlog.md"), "# TKA — Backlog\n");
  await writeFile(join(root, closed), `# TKA — Closed\n\n${linked.slice(linked.indexOf("- **linked**")).replace("Status: draft", "Status: done")}- **bare** — Bare\n  - Status: done\n  - Plan: -\n`);
  const report = await pm("validate");
  assert.equal(report.code, 1);
  assert.match(report.out, /C4 linked: closed as 'done', but plan .*linked\.md is still 'draft'/);
  assert.match(report.out, /C6 bare: /);
});
