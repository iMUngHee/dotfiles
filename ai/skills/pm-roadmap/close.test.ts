// `close` and `drop` end an item that has no plan; an item with one ends together with it.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
    if (!args.includes("--plan")) {
      const command = args.includes("done") ? "--status done'" : `--status dropped --reason "<why it stopped>"'`;
      assert.ok(refused.out.includes(`'pm complete TKA linked --plan ${plan} ${command}`), refused.out);
    }
    assert.deepEqual(await files(), before, `${args.join(" ")} wrote nothing`);
  }
  assert.equal((await pm("complete", "TKA", "linked", "--plan", plan, "--status", "done")).code, 0);
  assert.equal((await pm("validate")).code, 0);
});

test("an item keeps the link to its plan until the plan ends", async (t) => {
  const { root, pm, read, backlog } = await fixture(t);
  const { plan } = await reservePlan(root, "linked");
  assert.equal((await pm("persist", "TKA", "linked", plan)).code, 0);
  let hint = "";
  for (const status of ["draft", "active"]) {
    if (status === "active") assert.equal((await pm("approve", "TKA", "linked")).code, 0);
    const before = await read(backlog);
    for (const target of ["-", ".agents/plans/other.md"]) {
      const refused = await pm("plan", "TKA", "linked", target);
      assert.equal(refused.code, 1, `${status} → ${target}`);
      assert.match(refused.out, new RegExp(`still ${status}`));
      assert.equal(await read(backlog), before, `${status} → ${target} wrote nothing`);
      hint = refused.out;
    }
  }
  const command = hint.match(/'pm (complete [^"]*)"/)?.[1].trim().split(" ") ?? [];
  assert.equal((await pm(...command, "x")).code, 0, `the command in: ${hint}`);
  assert.match(await read(plan), /^status: dropped$/m);
  assert.equal((await pm("validate")).code, 0);
});

test("a link to a plan that is gone or has ended can be cleared, and the item planned again", async (t) => {
  const { root, pm, read, backlog } = await fixture(t);
  await pm("add", "planless", "--task", "TKA");
  await pm("add", "broken", "Broken", "--task", "TKA");
  const ended = ".agents/plans/2026-06-01-ended.md";
  await mkdir(join(root, ".agents/plans"), { recursive: true });
  await writeFile(join(root, ended), "---\nid: ended\nstatus: done\n---\n# ended\n");
  for (const target of [".agents/plans/2026-06-01-gone.md", ended]) {
    assert.equal((await pm("plan", "TKA", "broken", target)).code, 0);
    const cleared = await pm("plan", "TKA", "broken", "-");
    assert.equal(cleared.code, 0, cleared.out);
    assert.match(await read(backlog), /\*\*broken\*\* — Broken\n  - Priority: P2\n  - Status: open\n  - Plan: -\n/);
    assert.equal((await pm("validate")).code, 0);
  }
  const { plan } = await reservePlan(root, "broken");
  const persisted = await pm("persist", "TKA", "broken", plan);
  assert.equal(persisted.code, 0, persisted.out);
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
