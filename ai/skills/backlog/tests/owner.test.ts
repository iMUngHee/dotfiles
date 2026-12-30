import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runCli } from "../src/cli.ts";

test("assign, reassign and clear an item without changing eligibility or unowned output", async t => {
  const root = await mkdtemp(join(tmpdir(), "backlog-owner-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pm = (...args: string[]) => runCli(root, args);
  const contents = () => readFile(join(root, ".agents/tasks/APP/backlog.md"), "utf8");
  await pm("task", "create", "APP");
  await pm("add", "first", "--task", "APP");
  await pm("add", "second", "--task", "APP", "--owner", "beta");
  await pm("depend", "APP", "second", "first");
  const before = await contents();
  const listing = await pm("list", "--json");
  const { eligible, blocked } = JSON.parse(listing.out);
  assert.equal("owner" in eligible[0], false);
  assert.equal(blocked[0].owner, "beta");
  assert.match((await pm("list")).out, /APP\/second.*@beta/);

  for (const owner of ["alpha", "agent-2"]) {
    assert.equal((await pm("owner", "APP", "first", owner)).code, 0);
    assert.ok((await pm("list")).out.includes("@" + owner));
    assert.equal(JSON.parse((await pm("list", "--json")).out).eligible[0].owner, owner);
    assert.equal(JSON.parse((await pm("get", "first")).out).owner, owner);
    assert.ok((await pm("next", "first")).out.includes("@" + owner));
  }
  await pm("owner", "APP", "first", "-");
  assert.equal(await contents(), before);
  assert.deepEqual(await pm("list", "--json"), listing);
  await assert.rejects(pm("owner", "APP", "missing", "alpha"), /not in/);
  await assert.rejects(pm("owner", "APP", "first"), /missing/);
  await assert.rejects(pm("owner", "APP", "first", "a b"), /owner/);
  await assert.rejects(pm("add", "bad", "--task", "APP", "--owner"), /owner/);
  await assert.rejects(pm("add", "bad", "--task", "APP", "--owner", "a\nb"), /owner/);
  assert.equal(await contents(), before);
});
