// A plan without `pm_loop` belongs to the loop, for every command that reads the field.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runCli } from "../src/cli.ts";
import { stagePlan } from "../../../lib/worktree.mjs";
import { initRepo, reservePlan } from "./test-repo.ts";

test("a plan without pm_loop is a loop plan and not a standalone one", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pm-loop-field-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const plan = ".agents/plans/2026-06-22-bare.md";
  const pm = async (...args: string[]) => runCli(root, args).catch((error: Error) => ({ out: error.message, code: 1 }));
  await mkdir(join(root, ".agents/plans"), { recursive: true });
  await writeFile(join(root, plan), "---\nid: bare\nstatus: draft\n---\n# bare\n");
  await pm("task", "create", "TKA");
  await pm("add", "bare", "Bare", "--task", "TKA");
  await pm("plan", "TKA", "bare", plan);

  for (const args of [["approve", "--standalone", "--plan", plan], ["complete", "--standalone", "--plan", plan]]) {
    const refused = await pm(...args);
    assert.equal(refused.code, 1, args.join(" "));
    assert.match(refused.out, /not standalone/);
  }
  assert.match(await readFile(join(root, plan), "utf8"), /status: draft/);

  assert.equal((await pm("approve", "TKA", "bare")).code, 0);
  assert.equal((await pm("complete", "TKA", "bare", "--plan", plan, "--status", "done")).code, 0);
  const corrected = await pm("reclassify", "TKA", "bare", "--plan", plan, "--status", "dropped", "--reason", "x");
  assert.equal(corrected.code, 0, corrected.out);
});

async function filesUnder(dir: string): Promise<[string, string][]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const paths = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort();
  return Promise.all(paths.map(async (path): Promise<[string, string]> => [path, await readFile(path, "utf8")]));
}

test("a standalone plan is not persisted into a task", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pm-loop-persist-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initRepo(root);
  const pm = async (...args: string[]) => runCli(root, args).catch((error: Error) => ({ out: error.message, code: 1 }));
  await pm("task", "create", "TKA");
  await pm("add", "waiting", "--task", "TKA");
  const solo = await reservePlan(root, "solo", { pmLoop: false });
  const waiting = await reservePlan(root, "waiting", { pmLoop: false });

  const before = await filesUnder(join(root, ".agents"));
  for (const [id, plan] of [["solo", solo.plan], ["waiting", waiting.plan]]) {
    const refused = await pm("persist", "TKA", id, plan);
    assert.equal(refused.code, 1, refused.out);
    assert.ok(refused.out.includes(`'pm persist --standalone --id ${id} --plan ${plan}'`), refused.out);
    assert.match(refused.out, /pm_loop: true/);
    assert.deepEqual(await filesUnder(join(root, ".agents")), before, `persisting ${id} wrote nothing`);
  }

  const command = ["persist", "--standalone", "--id", "solo", "--plan", solo.plan];
  assert.equal((await pm(...command)).code, 0);
  const saved = await pm("persist", "TKA", "solo", solo.plan);
  assert.equal(saved.code, 1);
  assert.ok(saved.out.includes(`'pm ${command.join(" ")}'`), saved.out);
  assert.equal((await pm(...command)).code, 0, "the command also repeats a standalone persist");

  await stagePlan({ root, id: "waiting", content: waiting.content.replace("pm_loop: false", "pm_loop: true") });
  assert.equal((await pm("persist", "TKA", "waiting", waiting.plan)).code, 0);
  assert.equal((await pm("validate")).code, 0);
});
