import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, realpath, rename, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  bindSession,
  cancelProvisional,
  ensureManagedWorktree,
  ensureCurrent,
  ensureSession,
  reservationPaths,
  resolveCurrent,
  resolveSession,
  sessionBindingPaths,
  stagePlan,
  unbindSession,
  validateManagedWorktrees,
  withCurrentLocks,
  wireManagedStore,
  writeCurrentCAS,
  pruneManagedWorktree,
} from "../worktree.mjs";
import { acquireLock, releaseLock } from "../../skills/backlog/src/store.ts";
import * as ops from "../../skills/backlog/src/ops.ts";
import { acquireOwnerLock, inspectOwnerLock, releaseOwnerLock } from "../owner-lock.mjs";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "worktree-engine-")));
  git(root, "init", "-b", "main");
  git(root, "config", "user.email", "test@example.com");
  git(root, "config", "user.name", "Test");
  await writeFile(join(root, "README.md"), "main\n");
  git(root, "add", "README.md");
  git(root, "commit", "-m", "main");
  git(root, "checkout", "-b", "release/test");
  await writeFile(join(root, "BASE.txt"), "alternate\n");
  git(root, "add", "BASE.txt");
  git(root, "commit", "-m", "alternate base");
  const baseCommit = git(root, "rev-parse", "HEAD");
  git(root, "checkout", "main");
  await mkdir(join(root, ".agents", "tasks"), { recursive: true });
  await mkdir(join(root, ".agents", "plans"), { recursive: true });
  await mkdir(join(root, ".agents", "state"), { recursive: true });
  return { root, baseCommit };
}

async function mappedPlan(root, id, { status = "draft" } = {}) {
  const ensured = await ensureManagedWorktree({ root, id, base: "main" });
  const plan = `.agents/plans/2026-07-22-${id}.md`;
  await writeFile(join(root, plan), `---\nid: ${id}\ntitle: ${id}\nstatus: ${status}\nbase_branch: main\nbase_commit: ${ensured.base_commit}\nbranch: ${ensured.branch}\nworktree: ${ensured.worktree}\n---\n`);
  await writeFile(join(ensured.execution_root, ".agents", "state", "current.txt"), `${plan}\n`);
  return { ...ensured, plan };
}

test("alternate-base ensure creates one reusable managed worktree with shared/local topology", async (t) => {
  const { root, baseCommit } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  const first = await ensureManagedWorktree({ root, id: "feature-a", base: "release/test" });
  assert.equal(first.base_commit, baseCommit);
  assert.equal(git(first.execution_root, "rev-parse", "HEAD"), baseCommit);
  assert.equal(git(first.execution_root, "branch", "--show-current"), "agent/feature-a");
  assert.equal(await realpath(join(first.execution_root, ".agents", "tasks")), await realpath(join(root, ".agents", "tasks")));
  assert.equal(await realpath(join(first.execution_root, ".agents", "plans")), await realpath(join(root, ".agents", "plans")));
  assert.equal((await stat(join(first.execution_root, ".agents", "state"))).isDirectory(), true);

  const countBefore = git(root, "worktree", "list", "--porcelain").match(/^worktree /gm)?.length;
  const second = await ensureManagedWorktree({ root, id: "feature-a", base: "release/test" });
  const countAfter = git(root, "worktree", "list", "--porcelain").match(/^worktree /gm)?.length;
  assert.equal(second.execution_root, first.execution_root);
  assert.equal(countAfter, countBefore);
  if (process.platform === "win32") {
    const differentlyCased = await ensureManagedWorktree({
      root, id: "feature-a", base: "release/test", worktree: first.execution_root.toLowerCase(),
    });
    assert.equal(await realpath(differentlyCased.execution_root), await realpath(first.execution_root));
    assert.equal(git(root, "worktree", "list", "--porcelain").match(/^worktree /gm)?.length, countBefore);
  }
  await assert.rejects(
    ensureManagedWorktree({ root, id: "feature-other", base: "main", branch: first.branch }),
    /already checked out/,
  );
  await assert.rejects(
    ensureManagedWorktree({ root, id: "feature-other", base: "main", branch: "agent/feature-other", worktree: first.worktree }),
    /occupied by branch/,
  );
  await assert.rejects(
    ensureManagedWorktree({ root, id: "outside-managed-root", base: "main", worktree: "elsewhere/outside" }),
    /must be below/,
  );
});

test("managed topology repairs wrong links and refuses non-empty real shared paths", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const repairedPath = join(root, ".agents", "worktrees", "repair-links");
  git(root, "worktree", "add", "-b", "agent/repair-links", repairedPath, "main");
  await mkdir(join(repairedPath, ".agents"), { recursive: true });
  await symlink("missing-tasks", join(repairedPath, ".agents", "tasks"));
  await symlink("missing-plans", join(repairedPath, ".agents", "plans"));
  const repaired = await ensureManagedWorktree({ root, id: "repair-links", base: "main" });
  assert.equal(await realpath(join(repaired.execution_root, ".agents", "tasks")), await realpath(join(root, ".agents", "tasks")));
  assert.equal(await realpath(join(repaired.execution_root, ".agents", "plans")), await realpath(join(root, ".agents", "plans")));

  const conflictPath = join(root, ".agents", "worktrees", "store-conflict");
  git(root, "worktree", "add", "-b", "agent/store-conflict", conflictPath, "main");
  await mkdir(join(conflictPath, ".agents", "tasks"), { recursive: true });
  await writeFile(join(conflictPath, ".agents", "tasks", "local.md"), "do not delete\n");
  await assert.rejects(ensureManagedWorktree({ root, id: "store-conflict", base: "main" }), /store conflict/);
  assert.equal(await readFile(join(conflictPath, ".agents", "tasks", "local.md"), "utf8"), "do not delete\n");
});

test("ensure brings back a worktree whose directory was deleted by hand", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const first = await ensureManagedWorktree({ root, id: "deleted", base: "main" });
  await rm(first.execution_root, { recursive: true });
  const again = await ensureManagedWorktree({ root, id: "deleted", base: "main" });
  assert.equal(again.status, "created");
  assert.equal(git(first.execution_root, "branch", "--show-current"), "agent/deleted");
});

test("managed worktree creation rejects a symlinked physical escape before reservation or checkout writes", async (t) => {
  const { root } = await fixture();
  const outside = await realpath(await mkdtemp(join(tmpdir(), "managed-escape-outside-")));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });
  const managedRoot = join(root, ".agents", "worktrees");
  await mkdir(managedRoot, { recursive: true });
  await symlink(outside, join(managedRoot, "escape"), "dir");
  const reservationDir = reservationPaths(root, "symlink-escape").dir;
  assert.equal(await stat(reservationDir).then(() => true).catch(() => false), false, "preflight begins without reservation scaffolding");

  await assert.rejects(
    ensureManagedWorktree({
      root,
      id: "symlink-escape",
      base: "main",
      worktree: ".agents/worktrees/escape/child",
    }),
    /managed worktree.*physical boundary|symlinked managed worktree ancestor/,
  );
  assert.equal(await stat(join(outside, "child")).then(() => true).catch(() => false), false, "outside checkout was never created");
  assert.equal(await stat(reservationDir).then(() => true).catch(() => false), false, "rejected preflight creates no reservation directory");
  assert.equal(await stat(reservationPaths(root, "symlink-escape").json).then(() => true).catch(() => false), false, "reservation was never written");
});

test("current resolution routes main to mapped worktree and uses immutable base commit", async (t) => {
  const { root, baseCommit } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const ensured = await ensureManagedWorktree({ root, id: "feature-b", base: "release/test" });
  const planRel = ".agents/plans/2026-07-13-feature-b.md";
  await writeFile(join(root, planRel), `---\nid: feature-b\nstatus: draft\nbase_branch: release/test\nbase_commit: ${baseCommit}\nbranch: ${ensured.branch}\nworktree: ${ensured.worktree}\n---\n`);
  await writeFile(join(root, ".agents", "state", "current.txt"), `${planRel}\n`);
  await writeFile(join(ensured.execution_root, ".agents", "state", "current.txt"), `${planRel}\n`);

  git(root, "branch", "-f", "release/test", "main");
  const resolved = await resolveCurrent(root);
  assert.equal(resolved.status, "ok");
  assert.equal(resolved.execution_root, ensured.execution_root);
  assert.equal(resolved.base_commit, baseCommit);
  assert.equal(resolved.route_required, true);

  const fromExecutionRoot = await resolveCurrent(ensured.execution_root);
  assert.equal(fromExecutionRoot.status, "ok");
  assert.equal(fromExecutionRoot.route_required, false, "mapped worktree is already rooted");

  const wrong = await ensureManagedWorktree({ root, id: "feature-wrong", base: "main" });
  await writeFile(join(wrong.execution_root, ".agents", "state", "current.txt"), `${planRel}\n`);
  const fromWrongWorktree = await resolveCurrent(wrong.execution_root);
  assert.equal(fromWrongWorktree.status, "ok");
  assert.equal(fromWrongWorktree.execution_root, ensured.execution_root);
  assert.equal(fromWrongWorktree.route_required, true, "wrong worktree routes to the mapped owner");

  const legacyRel = ".agents/plans/2026-07-13-legacy.md";
  await writeFile(join(root, legacyRel), "---\nid: legacy\nstatus: draft\n---\n");
  await writeFile(join(wrong.execution_root, ".agents", "state", "current.txt"), `${legacyRel}\n`);
  const legacy = await resolveCurrent(wrong.execution_root);
  assert.equal(legacy.status, "legacy_unmapped");

  await writeFile(join(wrong.execution_root, ".agents", "state", "current.txt"), `${planRel}\n`);
  const repaired = await ensureCurrent({ root: wrong.execution_root });
  assert.equal(repaired.status, "ok");
  assert.equal(await readFile(join(wrong.execution_root, ".agents", "state", "current.txt"), "utf8"), "", "wrong local pointer is cleared");
  assert.equal(await readFile(join(root, ".agents", "state", "current.txt"), "utf8"), `${planRel}\n`, "main launcher selection is retained");

  await writeFile(join(root, planRel), (await readFile(join(root, planRel), "utf8")).replace("status: draft", "status: done"));
  const terminal = await ensureCurrent({ root });
  assert.equal(terminal.status, "terminal");
  assert.equal(await readFile(join(root, ".agents", "state", "current.txt"), "utf8"), "", "terminal exact-match launcher pointer is cleared");
});

test("ensure-current reports a typed target conflict when mapped target seeding loses its CAS", async (t) => {
  const { root, baseCommit } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const ensured = await ensureManagedWorktree({ root, id: "ensure-current-race", base: "main" });
  const planRel = ".agents/plans/2026-07-24-ensure-current-race.md";
  await writeFile(join(root, planRel), `---\nid: ensure-current-race\nstatus: draft\npm_loop: false\nbase_branch: main\nbase_commit: ${baseCommit}\nbranch: ${ensured.branch}\nworktree: ${ensured.worktree}\n---\n`);
  await unlink(reservationPaths(root, "ensure-current-race").json);
  await writeFile(join(root, ".agents", "state", "current.txt"), `${planRel}\n`);
  await writeFile(join(ensured.execution_root, ".agents", "state", "current.txt"), "");
  const newerRel = ".agents/plans/2026-07-24-newer-plan.md";
  await writeFile(join(root, newerRel), "---\nid: newer-plan\nstatus: active\npm_loop: false\n---\n");

  const barrier = await acquireOwnerLock(join(ensured.execution_root, ".agents", "state", "current.lock"), {
    operation: "test-ensure-current-race",
    retries: 0,
  });
  const pending = ensureCurrent({ root });
  const observed = pending.then(
    (result) => result,
    (error) => { throw error; },
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  await writeFile(join(ensured.execution_root, ".agents", "state", "current.txt"), `${newerRel}\n`);
  await releaseOwnerLock(barrier);

  const result = await observed;
  assert.equal(result.status, "pointer_conflict");
  assert.equal(result.failure_code, "target_current_changed");
  assert.equal(result.current, newerRel);
  assert.equal((await readFile(join(root, ".agents", "state", "current.txt"), "utf8")).trim(), planRel);
  assert.equal((await readFile(join(ensured.execution_root, ".agents", "state", "current.txt"), "utf8")).trim(), newerRel);
});

test("ensure-current reports a typed caller conflict when wrong-checkout cleanup loses its CAS", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const owner = await ensureManagedWorktree({ root, id: "caller-race-owner", base: "main" });
  const caller = await ensureManagedWorktree({ root, id: "caller-race-source", base: "main" });
  const planRel = ".agents/plans/2026-07-24-caller-race-owner.md";
  await writeFile(join(root, planRel), `---\nid: caller-race-owner\nstatus: draft\npm_loop: false\nbase_branch: main\nbase_commit: ${owner.base_commit}\nbranch: ${owner.branch}\nworktree: ${owner.worktree}\n---\n`);
  await unlink(reservationPaths(root, "caller-race-owner").json);
  await unlink(reservationPaths(root, "caller-race-source").json);
  await writeFile(join(root, ".agents", "state", "current.txt"), `${planRel}\n`);
  await writeFile(join(owner.execution_root, ".agents", "state", "current.txt"), `${planRel}\n`);
  await writeFile(join(caller.execution_root, ".agents", "state", "current.txt"), `${planRel}\n`);

  const barrier = await acquireOwnerLock(join(caller.execution_root, ".agents", "state", "current.lock"), {
    operation: "test-caller-cleanup-race",
    retries: 0,
  });
  const pending = ensureCurrent({ root: caller.execution_root });
  await new Promise((resolve) => setTimeout(resolve, 100));
  await writeFile(join(caller.execution_root, ".agents", "state", "current.txt"), "foreign.md\n");
  await releaseOwnerLock(barrier);

  const result = await pending;
  assert.equal(result.status, "pointer_conflict");
  assert.equal(result.failure_code, "caller_current_changed");
  assert.equal(result.current, "foreign.md");
  assert.equal((await readFile(join(caller.execution_root, ".agents", "state", "current.txt"), "utf8")).trim(), "foreign.md");
});

test("ensure-current reports a typed caller conflict when terminal cleanup loses its CAS", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const planRel = ".agents/plans/2026-07-24-terminal-race.md";
  await writeFile(join(root, planRel), "---\nid: terminal-race\nstatus: done\npm_loop: false\n---\n");
  await writeFile(join(root, ".agents", "state", "current.txt"), `${planRel}\n`);

  const barrier = await acquireOwnerLock(join(root, ".agents", "state", "current.lock"), {
    operation: "test-terminal-cleanup-race",
    retries: 0,
  });
  const pending = ensureCurrent({ root });
  await new Promise((resolve) => setTimeout(resolve, 100));
  await writeFile(join(root, ".agents", "state", "current.txt"), "foreign.md\n");
  await releaseOwnerLock(barrier);

  const result = await pending;
  assert.equal(result.status, "pointer_conflict");
  assert.equal(result.failure_code, "caller_current_changed");
  assert.equal(result.current, "foreign.md");
  assert.equal((await readFile(join(root, ".agents", "state", "current.txt"), "utf8")).trim(), "foreign.md");
});

test("raw CLI executes through a symlinked runtime parent exactly once", async (t) => {
  const { root } = await fixture();
  const aliasRoot = await mkdtemp(join(tmpdir(), "worktree-cli-alias-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  t.after(() => rm(aliasRoot, { recursive: true, force: true }));
  const runtimePath = fileURLToPath(new URL("../worktree.mjs", import.meta.url));
  const aliasDir = join(aliasRoot, "runtime");
  await symlink(dirname(runtimePath), aliasDir, "dir");
  const output = execFileSync(process.execPath, [
    join(aliasDir, "worktree.mjs"),
    "resolve-current",
    "--root", root,
  ], { encoding: "utf8" });
  assert.equal(output.trim().split("\n").filter((line) => line === "{").length, 1, "CLI emits one result");
  assert.equal(JSON.parse(output).status, "empty");
});

test("stage-plan reads the plan from standard input on every platform", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  await ensureManagedWorktree({ root, id: "stdin-plan", base: "main" });
  const runtimePath = fileURLToPath(new URL("../worktree.mjs", import.meta.url));
  // Windows has no /dev/stdin to open, so both spellings must mean the process's own input.
  for (const [spelling, content] of [["/dev/stdin", "---\nid: stdin-plan\n---\nfirst\n"], ["-", "---\nid: stdin-plan\n---\nsecond\n"]]) {
    const output = execFileSync(process.execPath, [
      runtimePath, "stage-plan", "--root", root, "--id", "stdin-plan", "--input", spelling,
    ], { encoding: "utf8", input: content });
    const staged = JSON.parse(output);
    assert.equal(await readFile(staged.stage, "utf8"), content, `--input ${spelling} stages standard input`);
  }
});

test("session bindings isolate exact plans by tool, repository, and session", async (t) => {
  const first = await fixture();
  const second = await fixture();
  const storeRoot = await mkdtemp(join(tmpdir(), "session-bindings-"));
  t.after(() => Promise.all([
    rm(first.root, { recursive: true, force: true }),
    rm(second.root, { recursive: true, force: true }),
    rm(storeRoot, { recursive: true, force: true }),
  ]));

  const planA = await mappedPlan(first.root, "session-plan-a");
  const planB = await mappedPlan(first.root, "session-plan-b");
  const planC = await mappedPlan(second.root, "session-plan-c");
  await writeFile(join(first.root, ".agents", "state", "current.txt"), `${planB.plan}\n`);
  await writeFile(join(second.root, ".agents", "state", "current.txt"), `${planC.plan}\n`);

  await bindSession({ root: first.root, tool: "claude", sessionId: "shared/session", plan: planA.plan, storeRoot });
  await bindSession({ root: first.root, tool: "claude", sessionId: "session-b", plan: planB.plan, storeRoot });
  await bindSession({ root: first.root, tool: "codex", sessionId: "shared/session", plan: planB.plan, storeRoot });
  await bindSession({ root: second.root, tool: "claude", sessionId: "shared/session", plan: planC.plan, storeRoot });

  assert.equal((await resolveSession({ root: first.root, tool: "claude", sessionId: "shared/session", storeRoot })).plan, planA.plan);
  assert.equal((await resolveSession({ root: first.root, tool: "claude", sessionId: "session-b", storeRoot })).plan, planB.plan);
  assert.equal((await resolveSession({ root: first.root, tool: "codex", sessionId: "shared/session", storeRoot })).plan, planB.plan);
  assert.equal((await resolveSession({ root: second.root, tool: "claude", sessionId: "shared/session", storeRoot })).plan, planC.plan);

  const firstPaths = sessionBindingPaths({ root: first.root, tool: "claude", sessionId: "shared/session", storeRoot });
  const secondPaths = sessionBindingPaths({ root: second.root, tool: "claude", sessionId: "shared/session", storeRoot });
  assert.notEqual(firstPaths.binding, secondPaths.binding, "repository digest partitions identical tool/session ids");
  assert.notEqual(firstPaths.lock, secondPaths.lock, "repository digest also partitions locks");

  await bindSession({ root: first.root, tool: "claude", sessionId: "shared/session", plan: planB.plan, storeRoot });
  assert.equal((await resolveSession({ root: first.root, tool: "claude", sessionId: "shared/session", storeRoot })).plan, planB.plan);
  assert.equal((await resolveSession({ root: second.root, tool: "claude", sessionId: "shared/session", storeRoot })).plan, planC.plan, "rebind in repo A leaves repo B untouched");

  await unbindSession({ root: first.root, tool: "claude", sessionId: "shared/session", storeRoot });
  assert.equal((await resolveSession({ root: first.root, tool: "claude", sessionId: "shared/session", storeRoot })).status, "unbound");
  assert.equal((await resolveSession({ root: second.root, tool: "claude", sessionId: "shared/session", storeRoot })).plan, planC.plan, "unbind in repo A leaves repo B untouched");
});

test("unbound main is plan-free while an execution checkout keeps local routing", async (t) => {
  const { root } = await fixture();
  const storeRoot = await mkdtemp(join(tmpdir(), "session-bindings-"));
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(storeRoot, { recursive: true, force: true })]));
  const local = await mappedPlan(root, "session-local");
  await writeFile(join(root, ".agents", "state", "current.txt"), `${local.plan}\n`);

  const unbound = await resolveSession({ root, tool: "claude", sessionId: "fresh", storeRoot });
  assert.deepEqual(
    Object.keys(unbound).filter((key) => ["plan", "title", "execution_root", "branch", "base_branch", "base_commit", "recovery"].includes(key)),
    [],
    "unbound main must not disclose launcher plan fields",
  );
  assert.deepEqual({ status: unbound.status, reason: unbound.reason }, { status: "unbound", reason: "missing_binding" });
  assert.equal((await resolveSession({ root, tool: "claude", sessionId: "", storeRoot })).reason, "missing_session_id");
  assert.equal((await resolveSession({ root, tool: "other", sessionId: "fresh", storeRoot })).reason, "invalid_tool");

  const rooted = await resolveSession({ root: local.execution_root, tool: "claude", sessionId: "fresh", storeRoot });
  assert.equal(rooted.status, "ok");
  assert.equal(rooted.plan, local.plan);
  assert.equal(rooted.binding_source, "checkout");
  assert.equal(rooted.route_required, false);
});

test("ensure-session is plainly unbound outside a git repository", async (t) => {
  const outside = await mkdtemp(join(tmpdir(), "session-outside-git-"));
  t.after(() => rm(outside, { recursive: true, force: true }));

  const ensured = await ensureSession({ root: outside, tool: "claude", sessionId: "fresh", storeRoot: outside });
  assert.deepEqual(
    { status: ensured.status, reason: ensured.reason, binding_status: ensured.binding_status, main_root: ensured.main_root },
    { status: "unbound", reason: "not_a_git_checkout", binding_status: "unbound", main_root: null },
  );
  // Match the engine's own prefix: a git built with translations words the rest in the locale.
  const gitFailure = /git rev-parse --show-toplevel failed/;
  await assert.rejects(resolveSession({ root: outside, tool: "claude", sessionId: "fresh", storeRoot: outside }), gitFailure);
  await assert.rejects(ensureSession({ root: join(outside, "missing"), tool: "claude", sessionId: "fresh", storeRoot: outside }));

  const orphan = join(outside, "orphan");
  await mkdir(orphan);
  await writeFile(join(orphan, ".git"), `gitdir: ${join(outside, "gone", ".git", "worktrees", "orphan")}\n`);
  await assert.rejects(ensureSession({ root: orphan, tool: "claude", sessionId: "fresh", storeRoot: outside }), gitFailure);

  // /dev is its own file system, so git there stops "up to mount point" instead.
  if (process.platform !== "win32") {
    assert.equal((await ensureSession({ root: "/dev", tool: "claude", sessionId: "fresh", storeRoot: outside })).reason, "not_a_git_checkout");
  }
});

test("ensure-session prunes only its exact stale binding", async (t) => {
  const { root } = await fixture();
  const foreign = await fixture();
  const storeRoot = await mkdtemp(join(tmpdir(), "session-bindings-"));
  t.after(() => Promise.all([
    rm(root, { recursive: true, force: true }),
    rm(foreign.root, { recursive: true, force: true }),
    rm(storeRoot, { recursive: true, force: true }),
  ]));
  const stale = await mappedPlan(root, "session-stale");
  const live = await mappedPlan(root, "session-live");
  await bindSession({ root, tool: "codex", sessionId: "stale", plan: stale.plan, storeRoot });
  await bindSession({ root, tool: "codex", sessionId: "live", plan: live.plan, storeRoot });
  await writeFile(join(root, stale.plan), (await readFile(join(root, stale.plan), "utf8")).replace("status: draft", "status: done"));

  const terminal = await ensureSession({ root, tool: "codex", sessionId: "stale", storeRoot });
  assert.equal(terminal.status, "terminal");
  assert.equal(terminal.binding_pruned, true);
  assert.equal((await resolveSession({ root, tool: "codex", sessionId: "live", storeRoot })).plan, live.plan);

  for (const [sessionId, payload, expected] of [
    ["missing", { main_root: root, plan: ".agents/plans/missing.md" }, "missing_plan"],
    ["wrong-root", { main_root: foreign.root, plan: stale.plan }, "binding_root_mismatch"],
  ]) {
    const paths = sessionBindingPaths({ root, tool: "codex", sessionId, storeRoot });
    await mkdir(paths.root_dir, { recursive: true, mode: 0o700 });
    await writeFile(paths.binding, `${JSON.stringify(payload)}\n`, { mode: 0o600 });
    const result = await ensureSession({ root, tool: "codex", sessionId, storeRoot });
    assert.equal(result.status, expected);
    assert.equal(result.binding_pruned, true);
    await assert.rejects(readFile(paths.binding), { code: "ENOENT" });
  }
});

test("session binding storage is private and rejects symlink redirection", async (t) => {
  const { root } = await fixture();
  const storeRoot = await mkdtemp(join(tmpdir(), "session-bindings-"));
  const redirectedRoot = await mkdtemp(join(tmpdir(), "session-redirect-"));
  const overrideLink = join(tmpdir(), `session-bindings-link-${process.pid}-${Date.now()}`);
  t.after(() => Promise.all([
    rm(root, { recursive: true, force: true }),
    rm(storeRoot, { recursive: true, force: true }),
    rm(redirectedRoot, { recursive: true, force: true }),
    rm(overrideLink, { recursive: true, force: true }),
  ]));
  const mapped = await mappedPlan(root, "session-private");
  const paths = sessionBindingPaths({ root, tool: "claude", sessionId: "private", storeRoot });
  await bindSession({ root, tool: "claude", sessionId: "private", plan: mapped.plan, storeRoot });
  // Windows mode bits do not represent POSIX permissions. Keep the symlink
  // redirection assertions below active on Windows too.
  if (process.platform !== "win32") {
    assert.equal((await stat(paths.managed_root)).mode & 0o777, 0o700);
    assert.equal((await stat(paths.binding)).mode & 0o777, 0o600);
  }

  await unbindSession({ root, tool: "claude", sessionId: "private", storeRoot });
  const victim = join(redirectedRoot, "victim.json");
  await writeFile(victim, "keep\n");
  await symlink(victim, paths.binding);
  assert.equal((await bindSession({ root, tool: "claude", sessionId: "private", plan: mapped.plan, storeRoot })).status, "binding_store_unsafe");
  assert.equal(await readFile(victim, "utf8"), "keep\n");

  await symlink(redirectedRoot, overrideLink);
  assert.equal((await bindSession({ root, tool: "claude", sessionId: "override", plan: mapped.plan, storeRoot: overrideLink })).status, "binding_store_unsafe");
});

test("concurrent rebinds leave one complete binding", async (t) => {
  const { root } = await fixture();
  const storeRoot = await mkdtemp(join(tmpdir(), "session-bindings-"));
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(storeRoot, { recursive: true, force: true })]));
  const planA = await mappedPlan(root, "session-race-a");
  const planB = await mappedPlan(root, "session-race-b");
  await Promise.all([
    bindSession({ root, tool: "codex", sessionId: "race", plan: planA.plan, storeRoot }),
    bindSession({ root, tool: "codex", sessionId: "race", plan: planB.plan, storeRoot }),
  ]);
  const resolved = await resolveSession({ root, tool: "codex", sessionId: "race", storeRoot });
  assert.equal(resolved.status, "ok");
  assert.equal([planA.plan, planB.plan].includes(resolved.plan), true);
  const paths = sessionBindingPaths({ root, tool: "codex", sessionId: "race", storeRoot });
  assert.equal([planA.plan, planB.plan].includes(JSON.parse(await readFile(paths.binding, "utf8")).plan), true);
});

test("pointer CAS preserves a newer selection", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const pointer = join(root, ".agents", "state", "current.txt");
  await writeFile(pointer, "newer.md\n");
  const result = await writeCurrentCAS(root, "older.md", "target.md");
  assert.deepEqual(result, { updated: false, current: "newer.md", reason: "cas_conflict" });
  assert.equal(await readFile(pointer, "utf8"), "newer.md\n");

  await writeFile(pointer, "observed.md\n");
  const concurrent = await Promise.all([
    writeCurrentCAS(root, "observed.md", "winner-a.md"),
    writeCurrentCAS(root, "observed.md", "winner-b.md"),
  ]);
  assert.equal(concurrent.filter((entry) => entry.updated).length, 1);
  assert.equal(concurrent.filter((entry) => entry.reason === "cas_conflict").length, 1);
  const selected = (await readFile(pointer, "utf8")).trim();
  assert.ok(selected === "winner-a.md" || selected === "winner-b.md");
});

test("pointer CAS is a physical no-op when the value is unchanged", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const pointer = join(root, ".agents", "state", "current.txt");
  await writeFile(pointer, "same.md\n");
  const before = await stat(pointer);
  await new Promise((resolve) => setTimeout(resolve, 20));

  const result = await writeCurrentCAS(root, "same.md", "same.md");

  assert.deepEqual(result, { updated: false, current: "same.md", reason: "unchanged" });
  assert.equal((await stat(pointer)).mtimeMs, before.mtimeMs);
});

test("ordered current locks serialize callers that request the same checkouts in inverse order", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const ensured = await ensureManagedWorktree({ root, id: "inverse-current-locks", base: "main" });
  const events = [];
  let enterFirst;
  const firstEntered = new Promise((resolve) => { enterFirst = resolve; });
  let releaseFirst;
  const firstMayExit = new Promise((resolve) => { releaseFirst = resolve; });

  const first = withCurrentLocks([root, ensured.execution_root], async () => {
    events.push("first-enter");
    enterFirst();
    await firstMayExit;
    events.push("first-exit");
  });
  await firstEntered;
  const second = withCurrentLocks([ensured.execution_root, root], async () => {
    events.push("second-enter");
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(events, ["first-enter"], "inverse-order contender waits instead of acquiring a partial lock set");
  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(events, ["first-enter", "first-exit", "second-enter"]);
});

test("a plan without a worktree is reported and never connected to one", async (t) => {
  const { root } = await fixture();
  const storeRoot = await mkdtemp(join(tmpdir(), "session-store-unmapped-"));
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(storeRoot, { recursive: true, force: true })]));
  const planRel = ".agents/plans/2026-07-13-unmapped.md";
  await writeFile(join(root, planRel), "---\nid: unmapped\ntitle: Unmapped\nstatus: draft\n---\n");
  const checkout = join(root, ".agents", "worktrees", "unmapped");
  git(root, "worktree", "add", "-b", "feature/unmapped", checkout, "main");
  await wireManagedStore(root, checkout);
  for (const at of [root, checkout]) await writeFile(join(at, ".agents", "state", "current.txt"), `${planRel}\n`);
  const snapshot = async () => [
    await readFile(join(root, planRel), "utf8"),
    git(root, "worktree", "list", "--porcelain"),
    git(root, "branch", "--list"),
    await readFile(reservationPaths(root, "unmapped").json, "utf8").catch(() => "none"),
  ];
  const before = await snapshot();

  for (const result of [
    await ensureCurrent({ root }),
    await ensureCurrent({ root: checkout }),
    await ensureSession({ root: checkout, tool: "codex", sessionId: "unmapped", storeRoot }),
  ]) {
    assert.equal(result.status, "legacy_unmapped");
    assert.equal(result.plan, planRel);
    assert.match(result.message, /records no worktree.*pm complete/);
  }
  assert.deepEqual(await snapshot(), before);
});

test("ensure-current settles only a reservation that matches the saved plan and has nothing staged", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const exact = await mappedPlan(root, "residual-exact");
  await writeFile(join(root, ".agents", "state", "current.txt"), `${exact.plan}\n`);
  assert.equal((await ensureCurrent({ root })).status, "ok");
  assert.equal(await readFile(reservationPaths(root, "residual-exact").json, "utf8").catch(() => ""), "");

  const staged = await mappedPlan(root, "residual-staged");
  await writeFile(join(root, ".agents", "state", "current.txt"), `${staged.plan}\n`);
  await stagePlan({ root, id: "residual-staged", content: "pending staged content\n" });
  const stagedPaths = reservationPaths(root, "residual-staged");
  const reservationBefore = await readFile(stagedPaths.json, "utf8");
  const blocked = await ensureCurrent({ root });
  assert.equal(blocked.status, "reservation_pending");
  assert.match(blocked.message, /run the same `pm persist` again/);
  assert.equal(await readFile(stagedPaths.json, "utf8"), reservationBefore);
  assert.equal(await readFile(stagedPaths.stage, "utf8"), "pending staged content\n");

  const moved = await mappedPlan(root, "residual-moved");
  await writeFile(join(root, ".agents", "state", "current.txt"), `${moved.plan}\n`);
  const movedPath = reservationPaths(root, "residual-moved").json;
  const reservation = JSON.parse(await readFile(movedPath, "utf8"));
  await writeFile(movedPath, JSON.stringify({ ...reservation, worktree: ".agents/worktrees/elsewhere" }));
  const mismatch = await ensureCurrent({ root });
  assert.equal(mismatch.status, "reservation_pending");
  assert.match(mismatch.message, /elsewhere.*cancel-provisional --id residual-moved/);
  assert.equal((await cancelProvisional({ root, id: "residual-moved" })).removed, true, "the command the message names works");
  assert.equal((await ensureCurrent({ root })).status, "ok");
});

test("provisional cancellation shares the PM lock and rechecks durable plan ownership", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const ensured = await ensureManagedWorktree({ root, id: "cancel-race", base: "main" });
  const testBarrier = await acquireLock(root, "test-barrier", { retries: 0 });
  const cancellation = cancelProvisional({ root, id: "cancel-race" });
  const planRel = ".agents/plans/2026-07-13-cancel-race.md";
  await writeFile(join(root, planRel), `---\nid: cancel-race\nstatus: draft\nbase_branch: main\nbase_commit: ${ensured.base_commit}\nbranch: ${ensured.branch}\nworktree: ${ensured.worktree}\n---\n`);
  await releaseLock(testBarrier);
  const result = await cancellation;
  assert.equal(result.reason, "owned_by_plan");
  assert.equal(git(root, "worktree", "list", "--porcelain").includes(ensured.execution_root.replaceAll("\\", "/")), true);
  assert.equal((await readFile(reservationPaths(root, "cancel-race").json, "utf8")).length > 0, true);
});

test("provisional cancellation removes only clean commit-free worktrees", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, "config", "status.showUntrackedFiles", "no");
  const clean = await ensureManagedWorktree({ root, id: "cancel-clean", base: "main" });
  assert.equal((await cancelProvisional({ root, id: "cancel-clean" })).reason, "cancelled");
  assert.equal(git(root, "worktree", "list", "--porcelain").includes(clean.execution_root.replaceAll("\\", "/")), false);

  const dirty = await ensureManagedWorktree({ root, id: "cancel-dirty", base: "main" });
  await writeFile(join(dirty.execution_root, "DIRTY.txt"), "dirty\n");
  assert.equal((await cancelProvisional({ root, id: "cancel-dirty" })).reason, "dirty");

  const committed = await ensureManagedWorktree({ root, id: "cancel-committed", base: "main" });
  await writeFile(join(committed.execution_root, "COMMITTED.txt"), "commit\n");
  git(committed.execution_root, "add", "COMMITTED.txt");
  git(committed.execution_root, "commit", "-m", "work");
  assert.equal((await cancelProvisional({ root, id: "cancel-committed" })).reason, "committed");

  const current = await ensureManagedWorktree({ root, id: "cancel-current", base: "main" });
  await writeFile(join(current.execution_root, ".agents", "state", "current.txt"), "in-flight.md\n");
  assert.equal((await cancelProvisional({ root, id: "cancel-current" })).reason, "current");
  assert.equal(git(root, "worktree", "list", "--porcelain").includes(current.execution_root.replaceAll("\\", "/")), true);
});

// `git worktree remove` deletes ignored files without a word, so the engine has to name them.
test("a worktree is kept while it holds ignored files the engine did not make", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, ".gitignore"), ".agents/\nbuild/\nnode_modules/\ntarget/\n*.local\n");
  git(root, "add", ".gitignore");
  git(root, "commit", "-m", "ignore");
  const left = [
    { file: "notes.local", named: "notes.local" },
    { file: "build/deep/output.bin", named: "build/" },
    { file: "target/CACHEDIR.TAG", named: "target/" },
    { file: " leading.local", named: " leading.local" },
    { file: ".agents/reports/finding.md", named: ".agents/reports/" },
    { file: ".agents/state/answers.json", named: ".agents/state/" },
    { file: ".agents/state/current.txt.bak", named: ".agents/state/" },
  ];
  for (const status of ["done", "dropped"]) {
    const mapped = await mappedPlan(root, `ignored-${status}`, { status });
    await writeFile(join(mapped.execution_root, ".agents", "state", "current.txt"), "");
    for (const { file, named } of left) {
      const path = join(mapped.execution_root, file);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, "only copy\n");
      await assert.rejects(pruneManagedWorktree({ root, plan: mapped.plan }), (error) => error.message.includes(`ignored files: ${named};`), named);
      assert.equal(await readFile(path, "utf8"), "only copy\n");
      await rm(path);
      if (/^[a-z]+\/$/.test(named)) await rm(join(mapped.execution_root, named), { recursive: true });
    }
    for (const leftover of [".agents/state/current.txt.tmp-1-2", ".agents/state/.current.lock.tmp-1-a/owner-a.json",
      "node_modules/pkg/index.js", "target/CACHEDIR.TAG", "target/debug/app"]) {
      const path = join(mapped.execution_root, leftover);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, "Signature: 8a477f597d28d172789f06886806bc55\n");
    }
    assert.equal((await pruneManagedWorktree({ root, plan: mapped.plan })).removed, true, "what can be made again holds nothing back");
    assert.notEqual(git(root, "show-ref", "--verify", `refs/heads/${mapped.branch}`), "");
  }

  const reserved = await ensureManagedWorktree({ root, id: "ignored-reserved", base: "main" });
  await writeFile(join(reserved.execution_root, "notes.local"), "only copy\n");
  assert.deepEqual(await cancelProvisional({ root, id: "ignored-reserved" }), { removed: false, reason: "ignored", files: ["notes.local"] });
  assert.equal(await readFile(join(reserved.execution_root, "notes.local"), "utf8"), "only copy\n");
  await rm(reserved.execution_root, { recursive: true });
  assert.equal((await cancelProvisional({ root, id: "ignored-reserved" })).removed, true, "a folder deleted by hand holds nothing back");
});

test("provisional cancellation clears a reservation whose worktree is already gone", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const orphan = await ensureManagedWorktree({ root, id: "cancel-orphan", base: "main" });
  const paths = reservationPaths(root, "cancel-orphan");
  await writeFile(paths.stage, "---\nid: cancel-orphan\n---\n");

  // Reproduce the observed incident: the worktree directory was removed by hand, so git no
  // longer lists it while the reservation JSON and staged plan stay behind.
  await rm(orphan.execution_root, { recursive: true, force: true });
  git(root, "worktree", "prune");
  assert.equal(git(root, "worktree", "list", "--porcelain").includes(orphan.execution_root.replaceAll("\\", "/")), false);

  const result = await cancelProvisional({ root, id: "cancel-orphan" });
  assert.equal(result.removed, true, "a reservation with no worktree is still the tool's to clean");
  assert.equal(result.reason, "reservation_only");
  assert.equal(await readFile(paths.json, "utf8").catch(() => ""), "", "reservation JSON removed");
  assert.equal(await readFile(paths.stage, "utf8").catch(() => ""), "", "staged plan removed");
});

test("a missing worktree does not bypass the durable plan-ownership guard", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const owned = await ensureManagedWorktree({ root, id: "cancel-orphan-owned", base: "main" });
  const planRel = ".agents/plans/2026-08-18-cancel-orphan-owned.md";
  await writeFile(join(root, planRel), `---\nid: cancel-orphan-owned\nstatus: active\nbase_branch: main\nbase_commit: ${owned.base_commit}\nbranch: ${owned.branch}\nworktree: ${owned.worktree}\n---\n`);
  await rm(owned.execution_root, { recursive: true, force: true });
  git(root, "worktree", "prune");

  const result = await cancelProvisional({ root, id: "cancel-orphan-owned" });
  assert.equal(result.removed, false, "a non-terminal plan still owns the reservation");
  assert.equal(result.reason, "owned_by_plan");
  assert.equal((await readFile(reservationPaths(root, "cancel-orphan-owned").json, "utf8")).length > 0, true);
});

test("validation reports provisional, abandoned, handoff, and orphan reservation states", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const clean = await ensureManagedWorktree({ root, id: "validate-clean", base: "main" });
  let report = await validateManagedWorktrees(root);
  assert.equal(report.ok, true);
  assert.deepEqual(report.reservations.find((entry) => entry.id === "validate-clean")?.state, "provisional");

  await writeFile(join(clean.execution_root, "DIRTY.txt"), "dirty\n");
  report = await validateManagedWorktrees(root);
  assert.equal(report.issues.some((issue) => issue.code === "abandoned_reservation_dirty" && issue.id === "validate-clean"), true);
  await rm(join(clean.execution_root, "DIRTY.txt"));

  const planRel = ".agents/plans/2026-07-13-validate-clean.md";
  await writeFile(join(root, planRel), `---\nid: validate-clean\nstatus: draft\nbase_branch: main\nbase_commit: ${clean.base_commit}\nbranch: ${clean.branch}\nworktree: ${clean.worktree}\n---\n`);
  report = await validateManagedWorktrees(root);
  assert.equal(report.issues.some((issue) => issue.code === "reservation_handoff_pending" && issue.plan === planRel), true);

  await writeFile(join(root, ".agents", "plans", "legacy-unmapped.md"), "---\nid: legacy-unmapped\nstatus: draft\n---\n");
  assert.equal((await validateManagedWorktrees(root)).issues.some((issue) => issue.plan?.endsWith("legacy-unmapped.md")), false, "default validates current plus reservations");
  assert.equal((await validateManagedWorktrees(root, { all: true })).issues.some((issue) => issue.code === "unmapped_plan" && issue.plan.endsWith("legacy-unmapped.md")), true, "--all audits every non-terminal plan");

  const reservationDir = join(root, ".agents", "worktree-reservations");
  await writeFile(join(reservationDir, "orphan.plan.md"), "orphan\n");
  await writeFile(join(reservationDir, "stage.plan.md.tmp-123"), "temp\n");
  report = await validateManagedWorktrees(root);
  assert.equal(report.issues.some((issue) => issue.code === "orphan_reservation_stage" && issue.id === "orphan"), true);
  assert.equal(report.issues.some((issue) => issue.code === "orphan_reservation_temp"), true);
});

test("validate --all warns about the worktrees that finished plans leave behind", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const finish = async (id, status = "done") => {
    const mapped = await mappedPlan(root, id, { status });
    await unlink(reservationPaths(root, id).json);
    await writeFile(join(mapped.execution_root, ".agents", "state", "current.txt"), "");
    return mapped;
  };
  const left = await finish("left-over");
  const moved = await finish("moved-on", "dropped");
  git(moved.execution_root, "checkout", "-b", "agent/next-work");
  const pruned = await finish("pruned");
  await pruneManagedWorktree({ root, plan: pruned.plan });
  const reused = await finish("reused");
  await writeFile(join(root, ".agents/plans/2026-07-23-owner.md"), (await readFile(join(root, reused.plan), "utf8")).replace("id: reused", "id: owner").replace("status: done", "status: active"));

  assert.deepEqual(await validateManagedWorktrees(root), { ok: true, issues: [], warnings: [], reservations: [] }, "only --all looks at finished plans");
  const report = await validateManagedWorktrees(root, { all: true });
  assert.equal(report.ok, true, "a worktree may still be needed until its branch is merged");
  assert.deepEqual(report.warnings, [
    { code: "finished_plan_worktree", plan: left.plan, status: "done", worktree: left.worktree },
    { code: "finished_plan_worktree_reused", plan: moved.plan, status: "dropped", worktree: moved.worktree, expected: moved.branch, actual: "agent/next-work" },
  ]);
  assert.equal(git(root, "worktree", "list", "--porcelain").includes(left.execution_root.replaceAll("\\", "/")), true, "validate removes nothing");

  const archived = left.plan.replace("plans/", "plans/archive/");
  await mkdir(join(root, ".agents/plans/archive"));
  await rename(join(root, left.plan), join(root, archived));
  assert.equal((await validateManagedWorktrees(root, { all: true })).warnings.some((warning) => warning.plan === archived), true, "archiving the plan does not hide its worktree");
  assert.equal((await pruneManagedWorktree({ root, plan: archived })).removed, true);
});

test("prune requires a terminal plan, refuses current/dirty worktrees, and preserves the branch", async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, "config", "status.showUntrackedFiles", "no");
  const ensured = await ensureManagedWorktree({ root, id: "feature-c", base: "main" });
  await unlink(reservationPaths(root, "feature-c").json);
  const planRel = ".agents/plans/2026-07-13-feature-c.md";
  const active = `---\nid: feature-c\nstatus: active\nbase_branch: main\nbase_commit: ${ensured.base_commit}\nbranch: ${ensured.branch}\nworktree: ${ensured.worktree}\n---\n`;
  await writeFile(join(root, planRel), active);
  await assert.rejects(pruneManagedWorktree({ root, plan: planRel }), /non-terminal plan/);

  await writeFile(join(root, planRel), active.replace("status: active", "status: done"));
  await writeFile(join(ensured.execution_root, "DIRTY.txt"), "keep\n");
  await assert.rejects(pruneManagedWorktree({ root, plan: planRel }), /dirty/);
  await rm(join(ensured.execution_root, "DIRTY.txt"));
  await writeFile(join(ensured.execution_root, ".agents", "state", "current.txt"), `${planRel}\n`);
  await assert.rejects(pruneManagedWorktree({ root, plan: planRel }), /current pointer/);
  await writeFile(join(ensured.execution_root, ".agents", "state", "current.txt"), "");
  const pruned = await pruneManagedWorktree({ root, plan: planRel });
  assert.equal(pruned.removed, true);
  assert.equal(git(root, "show-ref", "--verify", `refs/heads/${ensured.branch}`).length > 0, true);
});
