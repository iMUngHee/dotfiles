// Plan commands only record state, so main may call them for any plan. Another plan's worktree
// may not: there the caller is most likely in the wrong place.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { runCli } from "./pm-roadmap.ts";
import { initRepo, reservePlan } from "./test-repo.ts";

const STEPS = "# steps\n\n- [ ] 1. First\n";

async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "execution-root-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initRepo(root);
  await runCli(root, ["task", "create", "TKA"]);
  const other = await reservePlan(root, "other");
  await runCli(other.cwd, ["persist", "TKA", "other", other.plan]);
  const read = (path: string) => readFile(join(root, path), "utf8").catch(() => "");
  const store = async () => [
    await read(".agents/tasks/TKA/backlog.md"),
    await read(".agents/tasks/TKA/closed.md"),
    await read(".agents/state/current.txt"),
  ];
  return { root, other, read, store };
}

for (const standalone of [false, true]) {
  test(`main records every step of a ${standalone ? "standalone plan" : "linked plan"} and another plan's worktree none`, async (t) => {
    const { root, other, read, store } = await fixture(t);
    const mine = await reservePlan(root, "mine", { body: STEPS, pmLoop: !standalone });
    const flags = ["--standalone", "--plan", mine.plan];
    const commands = [
      standalone ? ["persist", "--id", "mine", ...flags] : ["persist", "TKA", "mine", mine.plan],
      standalone ? ["approve", ...flags] : ["approve", "TKA", "mine"],
      ["plan-step", "check", mine.plan, "1"],
      standalone ? ["complete", ...flags, "--status", "done"] : ["complete", "TKA", "mine", "--plan", mine.plan, "--status", "done"],
    ];
    const expected = [/status: draft/, /status: active/, /- \[x\] 1\./, /status: done/];
    for (const [i, command] of commands.entries()) {
      const before = [await read(mine.plan), ...(await store())];
      await assert.rejects(runCli(other.cwd, command), /execution root mismatch/, `${command[0]} from another plan's worktree`);
      assert.deepEqual([await read(mine.plan), ...(await store())], before, `${command[0]} wrote nothing`);
      const result = await runCli(root, command);
      assert.equal(result.code, 0, result.out);
      assert.match(await read(mine.plan), expected[i], `${command[0]} from main`);
    }
    assert.equal(await readFile(join(mine.cwd, ".agents/state/current.txt"), "utf8"), "", "the worktree's own pointer is cleared too");
  });
}

test("a missing plan worktree is named with the command that brings it back", async (t) => {
  const { root } = await fixture(t);
  const mine = await reservePlan(root, "mine", { branch: "topic/mine", worktree: ".agents/worktrees/elsewhere" });
  await runCli(mine.cwd, ["persist", "TKA", "mine", mine.plan]);
  await rm(mine.cwd, { recursive: true });
  const message = await runCli(root, ["approve", "TKA", "mine"]).then(() => "approved", (error: Error) => error.message);
  assert.match(message, /worktree is missing/);
  const named = message.match(/`pm (worktree ensure [^`]+)`/)?.[1];
  assert.ok(named, message);
  assert.equal((await runCli(root, named.split(" "))).code, 0);
  assert.equal((await runCli(root, ["approve", "TKA", "mine"])).code, 0);
  assert.equal(execFileSync("git", ["branch", "--show-current"], { cwd: mine.cwd, encoding: "utf8" }).trim(), "topic/mine");
});
