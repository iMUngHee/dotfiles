// Tests for archive.ts. Run: ./node_modules/.bin/tsx tests/archive.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, mkdir, writeFile, rename, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as ops from "../src/ops.ts";
import { archivePlans } from "../src/archive.ts";
import { runCli } from "../src/cli.ts";
import { initRepo } from "./test-repo.ts";
import { acquireLock, releaseLock, taskFile, readStamped, parseBlocks, getField } from "../src/store.ts";

const O = { nowDate: "2026-06-22", retries: 0 as number };
const exists = (p: string) => stat(p).then(() => true).catch(() => false);
async function planField(root: string, key: string, id: string): Promise<string | null> {
  const s = await readStamped(taskFile(root, key, "closed.md"));
  const b = s ? parseBlocks(s.content).blocks.find((x) => x.id === id) : null;
  return b ? getField(b, "Plan") : null;
}
async function makePlan(root: string, rel: string, status = "done") {
  await mkdir(join(root, ".agents", "plans"), { recursive: true });
  await writeFile(join(root, rel), `---\nid: p\nstatus: ${status}\n---\n# p\n`);
}
// create a closed item in task A linked to plan `rel`
async function closeWithPlan(root: string, id: string, rel: string, status = "done") {
  await makePlan(root, rel, status);
  await ops.itemAdd(root, { task: "A" }, { id, title: id }, O);
  await ops.itemSetPlan(root, "A", id, rel, O);
  await ops.completePlanFromRetro(root, "A", id, { terminalStatus: status as "done" | "dropped", reason: status === "dropped" ? "x" : undefined, planPath: rel, closedDate: "2026-01-01", ...O });
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), "archive-test-"));
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    await initRepo(root);
    await ops.taskCreate(root, "A", "A", O);
    // old terminal unreferenced → archived + closed.md pointer rewritten
    await closeWithPlan(root, "old-1", ".agents/plans/2026-01-01-old.md", "done");
    // recent terminal → protected by age
    await closeWithPlan(root, "recent-1", ".agents/plans/2026-06-20-recent.md", "done");

    const r = await archivePlans(root, { today: "2026-06-22" });
    assert.ok(r.moved.some((m) => m.plan === ".agents/plans/2026-01-01-old.md"), "old plan moved");
    assert.ok(!r.moved.some((m) => m.plan.includes("recent")), "recent plan protected by age");
    assert.equal(await exists(join(root, ".agents/plans/archive/2026-01-01-old.md")), true, "moved to archive/");
    assert.equal(await exists(join(root, ".agents/plans/2026-01-01-old.md")), false, "gone from plans/");
    assert.equal(await planField(root, "A", "old-1"), ".agents/plans/archive/2026-01-01-old.md", "closed.md pointer rewritten");
    assert.equal(await planField(root, "A", "recent-1"), ".agents/plans/2026-06-20-recent.md", "recent pointer unchanged");

    // ── D7/D9: an orphan-bearing closed.md aborts the archive BEFORE the plan is renamed ──
    // rewriteClosedPointer runs after the rename, so without the preflight a refusal would
    // leave the plan moved and its pointer stale.
    {
      await closeWithPlan(root, "guard-1", ".agents/plans/2026-01-03-guard.md", "done");
      const cl = taskFile(root, "A", "closed.md");
      const clean = (await readStamped(cl))!.content;
      await writeFile(cl, `${clean}\nSTRANDED-IN-CLOSED\n`);
      const corrupted = (await readStamped(cl))!.content;

      await assert.rejects(
        () => archivePlans(root, { today: "2026-06-22" }),
        /refusing to archive: A\/closed\.md/,
        "archiving refuses while a closed.md carries orphans",
      );
      assert.equal(await exists(join(root, ".agents/plans/2026-01-03-guard.md")), true, "plan NOT renamed by the aborted run");
      assert.equal(await exists(join(root, ".agents/plans/archive/2026-01-03-guard.md")), false, "nothing landed in archive/");
      assert.equal((await readStamped(cl))!.content, corrupted, "orphan text preserved byte-for-byte");

      await writeFile(cl, clean);
      const recovered = await archivePlans(root, { today: "2026-06-22" });
      assert.ok(recovered.moved.some((m) => m.plan === ".agents/plans/2026-01-03-guard.md"), "archives normally once repaired");
      assert.equal(await planField(root, "A", "guard-1"), ".agents/plans/archive/2026-01-03-guard.md", "pointer rewritten after repair");
    }

    // current.txt protection
    await closeWithPlan(root, "cur-1", ".agents/plans/2026-01-02-cur.md", "done");
    await mkdir(join(root, ".agents", "state"), { recursive: true });
    await writeFile(join(root, ".agents", "state", "current.txt"), ".agents/plans/2026-01-02-cur.md\n");
    const r2 = await archivePlans(root, { today: "2026-06-22" });
    assert.ok(!r2.moved.some((m) => m.plan.includes("cur")), "current.txt plan protected");
    await writeFile(join(root, ".agents", "state", "current.txt"), "");

    // a pointer in a secondary managed worktree protects the terminal plan too.
    await closeWithPlan(root, "secondary-1", ".agents/plans/2026-01-04-secondary.md", "done");
    const secondary = join(root, ".agents", "worktrees", "secondary");
    git("worktree", "add", "-b", "secondary", secondary, "main");
    await mkdir(join(secondary, ".agents", "state"), { recursive: true });
    await writeFile(join(secondary, ".agents", "state", "current.txt"), ".agents/plans/2026-01-04-secondary.md\n");
    const protectedRun = await archivePlans(root, { today: "2026-06-22" });
    assert.ok(protectedRun.skipped.some((s) => s.plan === "2026-01-04-secondary.md" && s.reason.startsWith("protected-by-current:")));
    await writeFile(join(secondary, ".agents", "state", "current.txt"), "");
    const afterCleanup = await archivePlans(root, { today: "2026-06-22" });
    assert.ok(afterCleanup.moved.some((m) => m.plan.endsWith("2026-01-04-secondary.md")), "archives after secondary pointer cleanup");

    // idempotent recovery: file already in archive/, closed.md still points at plans/
    await closeWithPlan(root, "rec-1", ".agents/plans/2026-01-03-rec.md", "done");
    await mkdir(join(root, ".agents", "plans", "archive"), { recursive: true });
    await rename(join(root, ".agents/plans/2026-01-03-rec.md"), join(root, ".agents/plans/archive/2026-01-03-rec.md"));
    const r3 = await archivePlans(root, { today: "2026-06-22" });
    assert.ok(r3.recovered.includes(".agents/plans/2026-01-03-rec.md"), "recovery detected");
    assert.equal(await planField(root, "A", "rec-1"), ".agents/plans/archive/2026-01-03-rec.md", "recovery rewrote pointer");

    // The recovery rewrite destroys orphans as surely as a move does.
    {
      await closeWithPlan(root, "rec-2", ".agents/plans/2026-01-05-rec.md", "done");
      await rename(join(root, ".agents/plans/2026-01-05-rec.md"), join(root, ".agents/plans/archive/2026-01-05-rec.md"));
      const cl = taskFile(root, "A", "closed.md");
      const clean = (await readStamped(cl))!.content;
      await writeFile(cl, `${clean}\nSTRANDED-IN-CLOSED\n`);
      await assert.rejects(() => archivePlans(root, { today: "2026-06-22" }), /refusing to archive: A\/closed\.md/);
      assert.match((await readStamped(cl))!.content, /STRANDED-IN-CLOSED/);
      await writeFile(cl, clean);
      assert.deepEqual((await archivePlans(root, { today: "2026-06-22" })).recovered, [".agents/plans/2026-01-05-rec.md"]);
    }

    // Archiving rewrites closed.md, so it waits for whoever is writing the store and then reads
    // what they wrote.
    {
      await closeWithPlan(root, "wait-1", ".agents/plans/2026-01-06-wait.md", "done");
      const writer = await acquireLock(root, "test-writer", { retries: 0 });
      const archiving = archivePlans(root, { today: "2026-06-22" });
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal(await exists(join(root, ".agents/plans/2026-01-06-wait.md")), true, "nothing moves while the store is locked");
      const cl = taskFile(root, "A", "closed.md");
      await writeFile(cl, `${(await readStamped(cl))!.content}- **late** — Closed meanwhile\n  - Status: dropped\n  - Plan: -\n  - Reason: x\n`);
      await releaseLock(writer);
      assert.equal((await archiving).moved.length, 1);
      assert.equal(await planField(root, "A", "wait-1"), ".agents/plans/archive/2026-01-06-wait.md");
      assert.equal(await planField(root, "A", "late"), "-", "the item closed meanwhile is still there");
    }

    // `pm archive-plans` reports what it moved, and what it would move with --dry-run.
    {
      const plan = ".agents/plans/2026-01-07-cli.md";
      await closeWithPlan(root, "cli-1", plan, "done");
      const preview = await runCli(root, ["archive-plans", "--dry-run", "--today", "2026-06-22"]);
      assert.equal(preview.out, `[dry-run] archived: ${plan} → .agents/plans/archive/2026-01-07-cli.md\n[dry-run] skipped 1`);
      assert.equal(await exists(join(root, plan)), true);
      assert.match((await runCli(root, ["archive-plans", "--today", "2026-01-08"])).out, /^nothing to archive /);
      assert.match((await runCli(root, ["archive-plans", "--today", "2026-06-22"])).out, /^archived: /);
      assert.equal(await planField(root, "A", "cli-1"), ".agents/plans/archive/2026-01-07-cli.md");
    }

    console.log("archive.test.ts OK");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

await main();
