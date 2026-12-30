// A flag that takes no value must not swallow the argument after it.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runCli } from "./pm-roadmap.ts";

test("flags without a value leave the next argument alone", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "flags-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pm = (...args: string[]) => runCli(root, args);
  const read = (path: string) => readFile(join(root, path), "utf8");

  await pm("add", "idea", "--inbox", "A new idea");
  assert.match(await read(".agents/tasks/_inbox.md"), /\*\*idea\*\* — A new idea\n/);

  const plan = "solo.md";
  await writeFile(join(root, plan), "---\nid: solo\nstatus: draft\npm_loop: false\n---\n# solo\n");
  assert.equal((await pm("approve", "--standalone", plan)).out, `approved standalone ${plan}`);

  await pm("task", "create", "TKA");
  await pm("add", "linked", "--task", "TKA");
  await pm("plan", "TKA", "linked", plan);
  assert.match((await pm("expunge", "--force", "TKA", "linked")).out, /expunged TKA\/linked/);
});
