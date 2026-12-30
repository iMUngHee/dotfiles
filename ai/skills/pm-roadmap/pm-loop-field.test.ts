// A plan without `pm_loop` belongs to the loop, for every command that reads the field.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runCli } from "./pm-roadmap.ts";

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
