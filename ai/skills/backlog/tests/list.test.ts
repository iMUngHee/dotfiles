import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runCli } from "../src/cli.ts";

test("list --task shows one task and refuses one that is not there", async t => {
  const root = await mkdtemp(join(tmpdir(), "backlog-list-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pm = (...args: string[]) => runCli(root, args);
  await pm("task", "create", "OLD");
  await pm("add", "old-item", "--task", "OLD");
  await pm("task", "create", "GOAL");
  await pm("add", "part-one", "--task", "GOAL");
  await pm("add", "part-two", "--task", "GOAL");
  await pm("depend", "GOAL", "part-two", "part-one");

  const { out } = await pm("list", "--task", "GOAL");
  assert.match(out, /GOAL\/part-one[\s\S]*Blocked[\s\S]*GOAL\/part-two/);
  assert.doesNotMatch(out, /OLD/);
  const listed: Record<"eligible" | "blocked", { id: string }[]> = JSON.parse((await pm("list", "--json", "--task", "GOAL")).out);
  assert.deepEqual([listed.eligible, listed.blocked].map(items => items.map(item => item.id)), [["part-one"], ["part-two"]]);
  assert.match((await pm("list")).out, /OLD\/old-item/);

  await assert.rejects(pm("list", "--task"), /missing <KEY>/);
  await assert.rejects(pm("list", "--task", ""), /no task ''/);
  await assert.rejects(pm("list", "--task", "ELSEWHERE"), /no task 'ELSEWHERE'/);
  await pm("close", "GOAL", "part-one", "--status", "done", "--reason", "built");
  await pm("close", "GOAL", "part-two", "--status", "done", "--reason", "built");
  assert.match((await pm("list", "--task", "GOAL")).out, /\(none\)/);
});
