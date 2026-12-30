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

test("of the sessions that claim an item together, one gets it and the rest are told who", async t => {
  const root = await mkdtemp(join(tmpdir(), "backlog-claim-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pm = (...args: string[]) => runCli(root, args);
  const ownerOf = async (id: string) => JSON.parse((await pm("get", id)).out).owner;
  await pm("task", "create", "APP");
  await pm("add", "first", "--task", "APP");

  const sessions = ["alpha", "beta", "gamma", "delta"];
  const tries = await Promise.allSettled(sessions.map(session => pm("claim", "APP", "first", session)));
  const won = sessions.filter((_, i) => tries[i].status === "fulfilled");
  assert.equal(won.length, 1);
  assert.equal(await ownerOf("first"), won[0]);
  for (const lost of tries.filter(entry => entry.status === "rejected")) {
    assert.match(String(lost.reason), new RegExp(`'first' belongs to ${won[0]}`));
  }

  assert.equal((await pm("claim", "APP", "first", won[0])).code, 0);
  await pm("owner", "APP", "first", "-");
  await pm("claim", "APP", "first", "epsilon");
  assert.equal(await ownerOf("first"), "epsilon");
  await assert.rejects(pm("claim", "APP", "first", "-"), /session name/);
  await assert.rejects(pm("claim", "APP", "first"), /missing/);
  await assert.rejects(pm("claim", "APP", "missing", "alpha"), /not in/);
  assert.equal(await ownerOf("first"), "epsilon");
});
