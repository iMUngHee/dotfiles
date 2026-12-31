#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  realpath,
  readdir,
  readlink,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { OwnerLockError, withOwnerLock } from "./owner-lock.mjs";

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SESSION_TOOLS = new Set(["claude", "codex"]);

class SessionBindingStoreError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

class TargetCurrentConflictError extends Error {
  constructor(current) {
    super(`target current conflict: ${current}`);
    this.current = current;
  }
}

function runGit(cwd, args, { allowFailure = false, trim = true } = {}) {
  try {
    const output = execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
    return trim ? output.trim() : output;
  } catch (error) {
    if (allowFailure) return null;
    const detail = error?.stderr?.toString().trim() || error?.message || String(error);
    throw new Error(`git ${args.join(" ")} failed: ${detail}`);
  }
}

async function exists(path) {
  return lstat(path).then(() => true).catch(() => false);
}

// Platform path semantics handle Windows separators and case without making
// case-sensitive Unix paths equivalent or resolving away symlink checks.
function samePath(left, right) {
  return relative(left, right) === "";
}

async function readText(path) {
  return readFile(path, "utf8").catch((error) => {
    if (error?.code === "ENOENT") return "";
    throw error;
  });
}

async function atomicWrite(path, content) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, content);
  await rename(tmp, path);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function sessionIdentityReason(tool, sessionId) {
  if (!SESSION_TOOLS.has(tool)) return "invalid_tool";
  if (typeof sessionId !== "string" || !sessionId.length) return "missing_session_id";
  return null;
}

function bindingStoreBase(storeRoot) {
  return resolve(storeRoot || process.env.PM_SESSION_BINDINGS_ROOT || tmpdir());
}

export function sessionBindingPaths({ root = process.cwd(), tool, sessionId, storeRoot } = {}) {
  const invalid = sessionIdentityReason(tool, sessionId);
  if (invalid) throw new Error(invalid);
  const main = mainCheckout(root);
  const uid = typeof process.getuid === "function" ? String(process.getuid()) : "unknown";
  const base = bindingStoreBase(storeRoot);
  const managedRoot = join(base, "pm-session-bindings", `uid-${uid}`, "v1");
  const toolDir = join(managedRoot, tool);
  const rootDir = join(toolDir, sha256(main));
  const sessionDigest = sha256(sessionId);
  return {
    base,
    managed_root: managedRoot,
    tool_dir: toolDir,
    root_dir: rootDir,
    binding: join(rootDir, `${sessionDigest}.json`),
    lock: join(rootDir, `${sessionDigest}.lock`),
    main_root: main,
    root_digest: sha256(main),
    session_digest: sessionDigest,
  };
}

async function pathInfo(path) {
  return lstat(path).catch((error) => {
    if (error?.code === "ENOENT") return null;
    throw error;
  });
}

async function assertSafeStorePath(path, kind) {
  const info = await pathInfo(path);
  if (!info) return null;
  if (info.isSymbolicLink()) throw new SessionBindingStoreError("binding_store_unsafe", `unsafe session binding ${kind} symlink: ${path}`);
  return info;
}

async function assertSafeStoreLayout(paths) {
  const base = await assertSafeStorePath(paths.base, "store root");
  if (base && !base.isDirectory()) throw new SessionBindingStoreError("binding_store_unsafe", `session binding store root is not a directory: ${paths.base}`);
  for (const path of [paths.managed_root, paths.tool_dir, paths.root_dir]) {
    const info = await assertSafeStorePath(path, "directory");
    if (info && !info.isDirectory()) throw new SessionBindingStoreError("binding_store_unsafe", `session binding path is not a directory: ${path}`);
  }
  const binding = await assertSafeStorePath(paths.binding, "file");
  if (binding && !binding.isFile()) throw new SessionBindingStoreError("binding_store_unsafe", `session binding path is not a file: ${paths.binding}`);
  const lock = await assertSafeStorePath(paths.lock, "lock");
  if (lock && !lock.isDirectory()) throw new SessionBindingStoreError("binding_store_unsafe", `session binding lock is not a directory: ${paths.lock}`);
}

async function prepareSessionBindingStore(paths) {
  await assertSafeStoreLayout(paths);
  await mkdir(paths.base, { recursive: true, mode: 0o700 });
  for (const path of [paths.managed_root, paths.tool_dir, paths.root_dir]) {
    await mkdir(path, { recursive: true, mode: 0o700 });
    const info = await assertSafeStorePath(path, "directory");
    if (!info?.isDirectory()) throw new SessionBindingStoreError("binding_store_unsafe", `session binding path is not a directory: ${path}`);
    await chmod(path, 0o700);
  }
  await assertSafeStoreLayout(paths);
}

async function atomicWritePrivate(path, content) {
  const current = await assertSafeStorePath(path, "file");
  if (current && !current.isFile()) throw new SessionBindingStoreError("binding_store_unsafe", `session binding path is not a file: ${path}`);
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  try {
    await writeFile(tmp, content, { flag: "wx", mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, path);
  } finally {
    await unlink(tmp).catch((error) => {
      if (error?.code !== "ENOENT") throw error;
    });
  }
}

async function withExclusiveFileLock(path, fn, { operation = "worktree", retries = 100, retryMs = 25 } = {}) {
  return withOwnerLock(path, operation, fn, { retries, retryMs });
}

export function parseFrontmatter(markdown) {
  const lines = markdown.split(/\r?\n/);
  if (lines[0] !== "---") return {};
  const result = {};
  for (let i = 1; i < lines.length && lines[i] !== "---"; i++) {
    const match = lines[i].match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (match) result[match[1]] = match[2].trim();
  }
  return result;
}

export function mainCheckout(root = process.cwd()) {
  const top = runGit(root, ["rev-parse", "--show-toplevel"]);
  const common = runGit(top, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  return dirname(common);
}

export function listGitWorktrees(root = process.cwd()) {
  const main = mainCheckout(root);
  const raw = runGit(main, ["worktree", "list", "--porcelain"]);
  const entries = [];
  let current = null;
  for (const line of raw.split("\n")) {
    if (line.startsWith("worktree ")) {
      current = { path: line.slice(9), branch: null, head: null };
      entries.push(current);
    } else if (current && line.startsWith("HEAD ")) current.head = line.slice(5);
    else if (current && line.startsWith("branch refs/heads/")) current.branch = line.slice("branch refs/heads/".length);
  }
  return entries;
}

function relativeManagedPath(main, absolutePath) {
  const rel = relative(main, absolutePath).split(sep).join("/");
  if (rel.startsWith("../") || rel === "..") throw new Error(`worktree escapes main checkout: ${absolutePath}`);
  return rel;
}

function assertManagedTarget(main, absolutePath) {
  const managedRoot = resolve(main, ".agents", "worktrees");
  const target = resolve(absolutePath);
  const rel = relative(managedRoot, target);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`managed worktree must be below ${managedRoot}: ${target}`);
  }
  return target;
}

async function assertManagedTargetPhysical(main, absolutePath) {
  const target = assertManagedTarget(main, absolutePath);
  const lexicalMain = resolve(main);
  const canonicalMain = await realpath(lexicalMain);
  const components = relative(lexicalMain, target).split(sep).filter(Boolean);
  let cursor = lexicalMain;
  for (const component of components) {
    cursor = join(cursor, component);
    const info = await lstat(cursor).catch((error) => {
      if (error?.code === "ENOENT") return null;
      throw error;
    });
    if (!info) break;
    if (info.isSymbolicLink()) throw new Error(`symlinked managed worktree ancestor: ${cursor}`);
    const canonical = await realpath(cursor);
    const physicalRel = relative(canonicalMain, canonical);
    if (physicalRel === ".." || physicalRel.startsWith(`..${sep}`) || isAbsolute(physicalRel)) {
      throw new Error(`managed worktree crosses physical boundary: ${cursor}`);
    }
  }
  return target;
}

async function isEmptyDirectory(path) {
  try {
    return (await readdir(path)).length === 0;
  } catch {
    return false;
  }
}

async function ensureDirectoryLink(target, linkPath) {
  const info = await lstat(linkPath).catch(() => null);
  if (info?.isSymbolicLink()) {
    const raw = await readlink(linkPath);
    const actual = resolve(dirname(linkPath), raw);
    if (samePath(actual, target)) return;
    await unlink(linkPath);
  } else if (info?.isDirectory() && await isEmptyDirectory(linkPath)) {
    await rm(linkPath, { recursive: true });
  } else if (info) {
    throw new Error(`store conflict: ${linkPath} is a non-empty real path`);
  }
  await mkdir(dirname(linkPath), { recursive: true });
  await symlink(target, linkPath);
}

async function ensureCommonExcludes(main) {
  const common = runGit(main, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const path = join(common, "info", "exclude");
  const entries = [
    ".agents/tasks",
    ".agents/plans",
    ".agents/state/",
    ".agents/worktrees/",
    ".agents/worktree-reservations/",
  ];
  const current = await readText(path);
  const present = new Set(current.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
  const missing = entries.filter((entry) => !present.has(entry));
  if (missing.length) await atomicWrite(path, `${current && !current.endsWith("\n") ? `${current}\n` : current}${missing.join("\n")}\n`);
}

// The formats before tasks/ kept the backlog in these files. Without this check a repository
// that still has one reads as an empty backlog and gets a second store written beside it.
export async function assertSupportedStore(root) {
  let main = root;
  try { main = mainCheckout(root); } catch { /* outside Git the root itself holds the store */ }
  for (const name of ["ROADMAP.md", "inbox.md"]) {
    if (await exists(join(main, ".agents", name))) {
      throw new Error(`unsupported legacy store: ${join(main, ".agents", name)} is from the format before .agents/tasks/`);
    }
  }
}

export async function wireManagedStore(main, executionRoot) {
  const mainAgents = join(main, ".agents");
  const targetAgents = join(executionRoot, ".agents");
  await mkdir(join(mainAgents, "tasks"), { recursive: true });
  await mkdir(join(mainAgents, "plans"), { recursive: true });
  await mkdir(targetAgents, { recursive: true });
  await ensureDirectoryLink(join(mainAgents, "tasks"), join(targetAgents, "tasks"));
  await ensureDirectoryLink(join(mainAgents, "plans"), join(targetAgents, "plans"));

  const statePath = join(targetAgents, "state");
  const stateInfo = await lstat(statePath).catch(() => null);
  if (stateInfo?.isSymbolicLink()) throw new Error(`state conflict: ${statePath} must be a real directory`);
  if (stateInfo && !stateInfo.isDirectory()) throw new Error(`state conflict: ${statePath} is not a directory`);
  await mkdir(statePath, { recursive: true });
  await ensureCommonExcludes(main);
}

export function reservationPaths(main, id) {
  const dir = join(main, ".agents", "worktree-reservations");
  return { dir, lock: join(dir, ".lock"), json: join(dir, `${id}.json`), stage: join(dir, `${id}.plan.md`) };
}

export async function withReservationLock(root, id, fn, options = {}) {
  const main = mainCheckout(root);
  const paths = reservationPaths(main, id);
  return withExclusiveFileLock(paths.lock, () => fn({ main, ...paths }), { operation: `reservation:${id}`, ...options });
}

export async function readReservation(root, id) {
  const main = mainCheckout(root);
  const paths = reservationPaths(main, id);
  const raw = await readText(paths.json);
  if (!raw) return null;
  try { return { ...JSON.parse(raw), paths }; }
  catch (error) { throw new Error(`reservation ${paths.json} is not valid JSON: ${error.message}`); }
}

export async function stagePlan({ root = process.cwd(), id, content }) {
  return withReservationLock(root, id, async ({ json, stage }) => {
    const raw = await readText(json);
    if (!raw) throw new Error(`reservation not found: ${id}`);
    const reservation = JSON.parse(raw);
    const sha256 = createHash("sha256").update(content).digest("hex");
    await atomicWrite(stage, content);
    reservation.stage_sha256 = sha256;
    await atomicWrite(json, `${JSON.stringify(reservation, null, 2)}\n`);
    return { id, stage, sha256 };
  });
}

function assertAncestor(main, ancestor, descendant, label) {
  const result = runGit(main, ["merge-base", "--is-ancestor", ancestor, descendant], { allowFailure: true });
  if (result === null) throw new Error(`${label}: ${ancestor} is not an ancestor of ${descendant}`);
}

function resolveBaseAndStart(main, { base, baseCommit, start }) {
  if (!base) throw new Error("base ref is required");
  const baseTip = runGit(main, ["rev-parse", "--verify", `${base}^{commit}`]);
  let historical = baseTip;
  if (baseCommit !== undefined) {
    if (!/^[0-9a-f]{40}$/i.test(baseCommit)) throw new Error("base commit must be a 40-character OID");
    historical = runGit(main, ["rev-parse", "--verify", `${baseCommit}^{commit}`]);
    if (historical.toLowerCase() !== baseCommit.toLowerCase()) throw new Error(`base commit does not resolve exactly: ${baseCommit}`);
  }
  assertAncestor(main, historical, baseTip, "historical base mismatch");
  const startCommit = start
    ? runGit(main, ["rev-parse", "--verify", `${start}^{commit}`])
    : historical;
  assertAncestor(main, historical, startCommit, "start commit mismatch");
  return { baseTip, baseCommit: historical, startCommit };
}

function normalizeReservation(reservation) {
  return { ...reservation, start_commit: reservation.start_commit || reservation.base_commit };
}

function assertReservationIdentity(existing, expected) {
  const normalized = normalizeReservation(existing);
  for (const key of ["id", "base_branch", "base_commit", "start_commit", "branch", "worktree"]) {
    if (normalized[key] !== expected[key]) throw new Error(`reservation conflict for ${expected.id}: ${key}`);
  }
  return normalized;
}

async function ensureManagedWorktreeLocked({ main, root, id, base, baseCommit, start, branch, worktree, paths }) {
  const refs = resolveBaseAndStart(main, { base, baseCommit, start });
  const targetBranch = branch || `agent/${id}`;
  const targetAbs = worktree
    ? (isAbsolute(worktree) ? worktree : resolve(main, worktree))
    : join(main, ".agents", "worktrees", id);
  if (samePath(targetAbs, main)) throw new Error("main checkout cannot be a plan execution worktree");
  await assertManagedTargetPhysical(main, targetAbs);
  const managedRel = relativeManagedPath(main, targetAbs);
  const worktrees = listGitWorktrees(main);
  const byPath = worktrees.find((entry) => samePath(entry.path, targetAbs));
  const byBranch = worktrees.find((entry) => entry.branch === targetBranch);
  if (byPath && byPath.branch !== targetBranch) throw new Error(`worktree path is occupied by branch ${byPath.branch}`);
  if (byBranch && !samePath(byBranch.path, targetAbs)) throw new Error(`branch ${targetBranch} is already checked out at ${byBranch.path}`);

  const branchCommit = runGit(main, ["rev-parse", "--verify", `refs/heads/${targetBranch}^{commit}`], { allowFailure: true });
  const existingRaw = await readText(paths.json);
  const existing = existingRaw ? JSON.parse(existingRaw) : null;
  let expectedStart = refs.startCommit;
  if (existing) expectedStart = normalizeReservation(existing).start_commit;
  else if (byPath?.head || branchCommit) expectedStart = byPath?.head || branchCommit;
  if (start && expectedStart !== refs.startCommit) throw new Error(`existing branch ${targetBranch} does not match start commit`);
  assertAncestor(main, refs.baseCommit, expectedStart, "target start mismatch");

  await mkdir(paths.dir, { recursive: true });
  const reservation = {
    id,
    base_branch: base,
    base_commit: refs.baseCommit,
    start_commit: expectedStart,
    branch: targetBranch,
    worktree: managedRel,
    source_checkout: relativeManagedPath(main, runGit(root, ["rev-parse", "--show-toplevel"])),
    expected_main_current: (await readText(join(main, ".agents", "state", "current.txt"))).trim(),
    created_at: new Date().toISOString(),
  };
  const persisted = existing ? assertReservationIdentity(existing, reservation) : reservation;
  if (!existing) await atomicWrite(paths.json, `${JSON.stringify(reservation, null, 2)}\n`);

  // Git keeps listing a worktree whose directory was deleted by hand; -f replaces that entry.
  const present = byPath && await exists(join(targetAbs, ".git"));
  if (!present) {
    await mkdir(dirname(targetAbs), { recursive: true });
    await assertManagedTargetPhysical(main, targetAbs);
    if (branchCommit) runGit(main, ["worktree", "add", ...(byPath ? ["-f"] : []), targetAbs, targetBranch]);
    else runGit(main, ["worktree", "add", "-b", targetBranch, targetAbs, expectedStart]);
  }
  await wireManagedStore(main, targetAbs);
  return {
    status: present ? "reused" : "created",
    main_root: main,
    execution_root: targetAbs,
    base_branch: base,
    base_commit: refs.baseCommit,
    start_commit: persisted.start_commit,
    branch: targetBranch,
    worktree: managedRel,
    reservation: relativeManagedPath(main, paths.json),
  };
}

export async function ensureManagedWorktree({ root = process.cwd(), id, base, baseCommit, start, branch, worktree } = {}) {
  if (!ID_RE.test(id || "")) throw new Error(`invalid worktree id '${id ?? ""}'`);
  const main = mainCheckout(root);
  await assertSupportedStore(main);
  const targetAbs = worktree
    ? (isAbsolute(worktree) ? worktree : resolve(main, worktree))
    : join(main, ".agents", "worktrees", id);
  if (samePath(targetAbs, main)) throw new Error("main checkout cannot be a plan execution worktree");
  await assertManagedTargetPhysical(main, targetAbs);
  return withReservationLock(main, id, ({ json, stage, lock, dir }) => ensureManagedWorktreeLocked({
    main,
    root,
    id,
    base,
    baseCommit,
    start,
    branch,
    worktree,
    paths: { json, stage, lock, dir },
  }));
}

async function loadPlan(main, planRel) {
  if (!planRel || isAbsolute(planRel) || planRel.split(/[\\/]/).includes("..")) throw new Error(`invalid plan path '${planRel}'`);
  const planPath = join(main, planRel);
  const markdown = await readText(planPath);
  if (!markdown) throw new Error(`plan not found: ${planRel}`);
  return { path: planPath, markdown, fields: parseFrontmatter(markdown) };
}

function executionRootFor(main, fields) {
  if (!fields.worktree) return null;
  const target = resolve(main, fields.worktree);
  if (samePath(target, main)) throw new Error("main checkout cannot be a plan execution worktree");
  relativeManagedPath(main, target);
  return assertManagedTarget(main, target);
}

async function findNonterminalPlanOwner(main, worktree) {
  const target = resolve(main, worktree);
  const plansDir = join(main, ".agents", "plans");
  for (const file of (await readdir(plansDir).catch(() => [])).filter((name) => name.endsWith(".md"))) {
    const rel = `.agents/plans/${file}`;
    const fields = parseFrontmatter(await readText(join(plansDir, file)));
    if (["draft", "active"].includes(fields.status) && fields.worktree && samePath(resolve(main, fields.worktree), target)) {
      return rel;
    }
  }
  return null;
}

async function resolvePlanReference({ checkout, main, plan: pointer }) {
  let plan;
  try {
    plan = await loadPlan(main, pointer);
  } catch (error) {
    return { status: "missing_plan", plan: pointer, checkout_root: checkout, main_root: main, error: error.message };
  }
  const fields = plan.fields;
  if (["done", "dropped"].includes(fields.status)) {
    return { status: "terminal", plan: pointer, plan_status: fields.status, checkout_root: checkout, main_root: main };
  }
  if (!["draft", "active"].includes(fields.status)) {
    return { status: "invalid_plan_status", plan: pointer, plan_status: fields.status || null, checkout_root: checkout, main_root: main };
  }
  if (!fields.base_branch || !/^[0-9a-f]{40}$/i.test(fields.base_commit || "") || !fields.branch || !fields.worktree) {
    return {
      status: "legacy_unmapped",
      plan: pointer,
      plan_status: fields.status,
      checkout_root: checkout,
      main_root: main,
      message: "the plan records no worktree, so no checkout can run it; save it again through /design or close it with `pm complete`",
    };
  }
  let executionRoot;
  try {
    executionRoot = executionRootFor(main, fields);
  } catch (error) {
    return { status: "invalid_mapping", plan: pointer, checkout_root: checkout, main_root: main, error: error.message };
  }
  const entry = listGitWorktrees(main).find((item) => samePath(item.path, executionRoot));
  if (!entry) return { status: "missing_worktree", plan: pointer, execution_root: executionRoot, checkout_root: checkout, main_root: main };
  if (entry.branch !== fields.branch) {
    return { status: "branch_mismatch", plan: pointer, execution_root: executionRoot, expected_branch: fields.branch, actual_branch: entry.branch, checkout_root: checkout, main_root: main };
  }
  return {
    status: "ok",
    plan: pointer,
    plan_status: fields.status,
    id: fields.id,
    title: fields.title || fields.id,
    main_root: main,
    checkout_root: checkout,
    execution_root: executionRoot,
    base_branch: fields.base_branch,
    base_commit: fields.base_commit,
    branch: fields.branch,
    worktree: fields.worktree,
    route_required: !samePath(checkout, executionRoot),
  };
}

export async function resolvePlan({ root = process.cwd(), plan } = {}) {
  const checkout = runGit(root, ["rev-parse", "--show-toplevel"]);
  const main = mainCheckout(checkout);
  return resolvePlanReference({ checkout, main, plan });
}

export async function resolveCurrent(root = process.cwd()) {
  const checkout = runGit(root, ["rev-parse", "--show-toplevel"]);
  const main = mainCheckout(checkout);
  const pointer = (await readText(join(checkout, ".agents", "state", "current.txt"))).trim();
  if (!pointer) return { status: "empty", checkout_root: checkout, main_root: main };
  return resolvePlanReference({ checkout, main, plan: pointer });
}

export async function writeCurrentCAS(checkoutRoot, expected, next) {
  const state = join(checkoutRoot, ".agents", "state");
  const pointer = join(state, "current.txt");
  const lock = join(state, "current.lock");
  return withExclusiveFileLock(lock, async () => {
    const current = (await readText(pointer)).trim();
    if (current !== (expected || "").trim()) return { updated: false, current, reason: "cas_conflict" };
    const normalizedNext = next?.trim() || "";
    if (current === normalizedNext) return { updated: false, current, reason: "unchanged" };
    await atomicWrite(pointer, normalizedNext ? `${normalizedNext}\n` : "");
    return { updated: true, current: normalizedNext, reason: "updated" };
  }, { operation: "current-cas" });
}

export async function withCurrentLocks(checkoutRoots, fn, options = {}) {
  const roots = [];
  for (const checkoutRoot of checkoutRoots) {
    const absolute = resolve(checkoutRoot);
    const canonical = await realpath(absolute).catch(() => absolute);
    if (!roots.includes(canonical)) roots.push(canonical);
  }
  roots.sort();
  const acquire = async (index) => {
    if (index === roots.length) return fn();
    const lock = join(roots[index], ".agents", "state", "current.lock");
    return withExclusiveFileLock(lock, () => acquire(index + 1), {
      operation: "current-set",
      ...options,
    });
  };
  return acquire(0);
}

export async function readCurrentLocked(checkoutRoot) {
  return (await readText(join(checkoutRoot, ".agents", "state", "current.txt"))).trim();
}

async function withCurrentLock(checkoutRoot, fn, options = {}) {
  const state = join(checkoutRoot, ".agents", "state");
  return withExclusiveFileLock(join(state, "current.lock"), async () => {
    const current = (await readText(join(state, "current.txt"))).trim();
    return fn(current);
  }, { operation: "current", ...options });
}

export async function syncPlanState({ root = process.cwd(), plan }) {
  const main = mainCheckout(root);
  const loaded = await loadPlan(main, plan);
  const target = executionRootFor(main, loaded.fields);
  if (!target) throw new Error("plan has no worktree mapping");
  const current = (await readText(join(target, ".agents", "state", "current.txt"))).trim();
  if (current && current !== plan) {
    const other = await loadPlan(main, current).catch(() => null);
    if (other && ["draft", "active"].includes(other.fields.status)) throw new TargetCurrentConflictError(current);
  }
  return writeCurrentCAS(target, current, plan);
}

function currentPointerConflict(result, failureCode, current, scope) {
  return {
    ...result,
    status: "pointer_conflict",
    failure_code: failureCode,
    current,
    expected_current: result.plan,
    message: `${scope} current changed while reconciling ${result.plan}: ${current}`,
  };
}

export async function ensureCurrent({ root = process.cwd() } = {}) {
  const result = await resolveCurrent(root);
  if (result.status === "ok") {
    return ensureMappedCurrent({ root, result });
  } else if (result.status === "terminal") {
    const cleared = await writeCurrentCAS(result.checkout_root, result.plan, "");
    if (!cleared.updated && cleared.current) {
      return currentPointerConflict(result, "caller_current_changed", cleared.current, "caller");
    }
  }
  return result;
}

function unboundSessionResult({ checkout, main, tool, sessionId, reason }) {
  return {
    status: "unbound",
    reason,
    tool: SESSION_TOOLS.has(tool) ? tool : null,
    session_id: typeof sessionId === "string" && sessionId.length ? sessionId : null,
    checkout_root: checkout,
    main_root: main,
    binding_status: "unbound",
  };
}

async function readSessionBinding(paths) {
  await assertSafeStoreLayout(paths);
  const info = await pathInfo(paths.binding);
  if (!info) return { state: "missing", raw: null, value: null };
  const raw = await readFile(paths.binding, "utf8");
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return { state: "invalid", raw, value: null, reason: "malformed_json" };
  }
  const keys = value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value).sort() : [];
  if (keys.join(",") !== "main_root,plan" || typeof value.main_root !== "string" || typeof value.plan !== "string") {
    return { state: "invalid", raw, value: null, reason: "invalid_schema" };
  }
  return { state: "ok", raw, value };
}

async function resolveSessionState({ root = process.cwd(), tool, sessionId, storeRoot } = {}) {
  const checkout = runGit(root, ["rev-parse", "--show-toplevel"]);
  const main = mainCheckout(checkout);
  const identityError = sessionIdentityReason(tool, sessionId);
  if (identityError) {
    return { result: unboundSessionResult({ checkout, main, tool, sessionId, reason: identityError }), paths: null, binding: null };
  }

  const paths = sessionBindingPaths({ root: checkout, tool, sessionId, storeRoot });
  let binding;
  try {
    binding = await readSessionBinding(paths);
  } catch (error) {
    const status = error instanceof SessionBindingStoreError ? error.code : "binding_store_error";
    return {
      result: {
        status,
        reason: error.message,
        tool,
        session_id: sessionId,
        checkout_root: checkout,
        main_root: main,
        binding_status: "unbound",
      },
      paths,
      binding: null,
    };
  }

  if (binding.state === "invalid") {
    return {
      result: {
        status: "invalid_binding",
        reason: binding.reason,
        tool,
        session_id: sessionId,
        checkout_root: checkout,
        main_root: main,
        binding_status: "stale",
      },
      paths,
      binding,
    };
  }

  if (binding.state === "ok") {
    // Git emits forward slashes on Windows, while older/native writers use
    // backslashes. Compare absolute paths using the platform's path semantics.
    if (!isAbsolute(binding.value.main_root) || !samePath(binding.value.main_root, main)) {
      return {
        result: {
          status: "binding_root_mismatch",
          reason: "stored_main_root_mismatch",
          tool,
          session_id: sessionId,
          checkout_root: checkout,
          main_root: main,
          binding_status: "stale",
        },
        paths,
        binding,
      };
    }
    const resolved = await resolvePlan({ root: checkout, plan: binding.value.plan });
    return {
      result: {
        ...resolved,
        tool,
        session_id: sessionId,
        binding_status: resolved.status === "ok" ? "bound" : "stale",
        binding_source: "session",
      },
      paths,
      binding,
    };
  }

  if (!samePath(checkout, main)) {
    const local = await resolveCurrent(checkout);
    if (local.status === "ok" && local.route_required === false) {
      return {
        result: {
          ...local,
          tool,
          session_id: sessionId,
          binding_status: "local",
          binding_source: "checkout",
        },
        paths,
        binding,
      };
    }
  }

  return {
    result: unboundSessionResult({ checkout, main, tool, sessionId, reason: "missing_binding" }),
    paths,
    binding,
  };
}

export async function resolveSession(options = {}) {
  return (await resolveSessionState(options)).result;
}

export async function bindSession({ root = process.cwd(), tool, sessionId, plan, storeRoot } = {}) {
  const checkout = runGit(root, ["rev-parse", "--show-toplevel"]);
  const main = mainCheckout(checkout);
  const identityError = sessionIdentityReason(tool, sessionId);
  if (identityError) return unboundSessionResult({ checkout, main, tool, sessionId, reason: identityError });
  const resolved = await resolvePlan({ root: checkout, plan });
  if (resolved.status !== "ok") {
    return { ...resolved, tool, session_id: sessionId, binding_status: "unbound", binding_source: "session" };
  }
  const paths = sessionBindingPaths({ root: checkout, tool, sessionId, storeRoot });
  try {
    await prepareSessionBindingStore(paths);
    await withExclusiveFileLock(paths.lock, async () => {
      await assertSafeStoreLayout(paths);
      await atomicWritePrivate(paths.binding, `${JSON.stringify({ main_root: main, plan })}\n`);
    }, { operation: `session-bind:${tool}` });
  } catch (error) {
    const status = error instanceof SessionBindingStoreError ? error.code : "binding_store_error";
    return {
      status,
      reason: error.message,
      tool,
      session_id: sessionId,
      checkout_root: checkout,
      main_root: main,
      binding_status: "unbound",
      binding_source: "session",
    };
  }
  return { ...resolved, tool, session_id: sessionId, binding_status: "bound", binding_source: "session" };
}

async function removeExactSessionBinding(paths, expectedRaw) {
  await prepareSessionBindingStore(paths);
  return withExclusiveFileLock(paths.lock, async () => {
    const current = await readSessionBinding(paths);
    if (current.state === "missing") return false;
    if (current.raw !== expectedRaw) return false;
    await unlink(paths.binding);
    return true;
  }, { operation: "session-unbind" });
}

export async function unbindSession({ root = process.cwd(), tool, sessionId, storeRoot } = {}) {
  const state = await resolveSessionState({ root, tool, sessionId, storeRoot });
  if (!state.paths || !state.binding?.raw) {
    return { status: "unbound", removed: false, reason: state.result.reason || "missing_binding" };
  }
  const removed = await removeExactSessionBinding(state.paths, state.binding.raw);
  return { status: "unbound", removed, reason: removed ? "removed" : "binding_changed" };
}

export async function ensureSession({ root = process.cwd(), tool, sessionId, storeRoot } = {}) {
  let state;
  try {
    state = await resolveSessionState({ root, tool, sessionId, storeRoot });
  } catch (error) {
    // Prompt adapters run in every directory a session opens, and outside a repository
    // there is no plan to route. resolve-session fails there on purpose: pm-band hides its
    // band line on that failure. LC_ALL=C keeps git's message untranslated. Only
    // the "(or any parent ...)" form means no repository was found; a linked worktree whose
    // gitdir is gone also says "not a git repository" and stays a visible failure.
    const probe = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: root, encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
    if (probe.status !== 0 && /not a git repository \(or any (of the )?parent/.test(probe.stderr ?? "")) {
      return unboundSessionResult({ checkout: null, main: null, tool, sessionId, reason: "not_a_git_checkout" });
    }
    throw error;
  }
  if (state.result.status === "ok") {
    const ensured = await ensureMappedCurrent({ result: state.result });
    return { ...ensured, tool, session_id: sessionId, binding_status: state.result.binding_status, binding_source: state.result.binding_source };
  }

  const pruneStatuses = new Set([
    "terminal",
    "missing_plan",
    "invalid_plan_status",
    "invalid_mapping",
    "missing_worktree",
    "branch_mismatch",
    "binding_root_mismatch",
    "invalid_binding",
  ]);
  if (state.paths && state.binding?.raw && pruneStatuses.has(state.result.status)) {
    const removed = await removeExactSessionBinding(state.paths, state.binding.raw);
    return { ...state.result, binding_pruned: removed, binding_status: "unbound" };
  }

  if (state.result.status === "unbound" && !samePath(state.result.checkout_root, state.result.main_root)) {
    const local = await ensureCurrent({ root: state.result.checkout_root });
    state = await resolveSessionState({ root: state.result.checkout_root, tool, sessionId, storeRoot });
    // The prompt adapter must see why this checkout's plan cannot run; resolving again would
    // report the checkout as plainly unbound.
    if (local.status === "legacy_unmapped" && state.result.status === "unbound") {
      return { ...local, tool, session_id: sessionId, binding_status: "unbound" };
    }
  }
  return state.result;
}

export async function assertPlanRoot({ root = process.cwd(), plan }) {
  const main = mainCheckout(root);
  const loaded = await loadPlan(main, plan);
  const expected = executionRootFor(main, loaded.fields);
  const actual = runGit(root, ["rev-parse", "--show-toplevel"]);
  const branch = runGit(actual, ["branch", "--show-current"]);
  if (!samePath(actual, expected) || branch !== loaded.fields.branch) {
    throw new Error(`execution root mismatch: expected ${expected} (${loaded.fields.branch}), got ${actual} (${branch})`);
  }
  return { ok: true, execution_root: actual, branch };
}

// The worktree a plan command runs in. Such a command records state and builds nothing, so main
// may call it; another plan's worktree may not, because there the caller is in the wrong place.
export async function planCommandRoot({ root = process.cwd(), plan, id }) {
  const main = mainCheckout(root);
  const owner = id ? await readReservation(main, id) : (await loadPlan(main, plan)).fields;
  if (!owner) throw new Error(`reservation not found: ${id}`);
  const expected = executionRootFor(main, owner);
  const actual = runGit(root, ["rev-parse", "--show-toplevel"]);
  if (!samePath(actual, expected) && !samePath(actual, main)) {
    throw new Error(`execution root mismatch: run this from ${expected} or from main, not from ${actual}`);
  }
  const entry = listGitWorktrees(main).find((item) => samePath(item.path, expected));
  if (!entry || !await exists(join(expected, ".git"))) {
    throw new Error(`the plan's worktree is missing: ${expected}; bring it back with \`pm worktree ensure --id ${owner.id} --base ${owner.base_branch} --base-commit ${owner.base_commit} --branch ${owner.branch} --path ${owner.worktree}\``);
  }
  if (entry.branch !== owner.branch) {
    throw new Error(`execution root mismatch: ${expected} is on ${entry.branch ?? "no branch"}, but the plan runs on ${owner.branch}`);
  }
  return expected;
}

// Removes the reservation of a plan that is already saved. `ensure` leaves one without staged
// content when it brings back the plan's worktree, and the plan holds everything in it. Staged
// content means `persist` stopped before its last step, which only `persist` can finish.
async function settleMappedReservation(result) {
  const { json, stage } = reservationPaths(result.main_root, result.id);
  if (!await exists(json) && !await exists(stage)) return result;
  const pending = (message) => ({ ...result, status: "reservation_pending", message });
  try {
    return await withReservationLock(result.main_root, result.id, async () => {
      const raw = await readText(json);
      const reservation = raw ? JSON.parse(raw) : null;
      if (await exists(stage) || reservation?.stage_sha256) return pending("persist stopped before its last step; run the same `pm persist` again");
      if (!reservation) return result;
      if (reservation.worktree !== result.worktree) {
        return pending(`the reservation is for ${reservation.worktree}, not for the plan's worktree; remove it with \`worktree.mjs cancel-provisional --id ${result.id}\``);
      }
      await unlink(json);
      return result;
    });
  } catch (error) {
    if (error instanceof OwnerLockError) return pending(error.message);
    throw error;
  }
}

async function ensureMappedCurrent({ result }) {
  const reconciled = await settleMappedReservation(result);
  if (reconciled.status !== "ok") return reconciled;
  const targetPointer = (await readText(join(reconciled.execution_root, ".agents", "state", "current.txt"))).trim();
  if (targetPointer !== reconciled.plan) {
    let targetResult;
    try {
      targetResult = await syncPlanState({ root: reconciled.main_root, plan: reconciled.plan });
    } catch (error) {
      if (error instanceof TargetCurrentConflictError) {
        return currentPointerConflict(reconciled, "target_current_changed", error.current, "target");
      }
      throw error;
    }
    if (!targetResult.updated && targetResult.current !== reconciled.plan) {
      return currentPointerConflict(reconciled, "target_current_changed", targetResult.current, "target");
    }
  }
  if (reconciled.route_required && !samePath(reconciled.checkout_root, reconciled.main_root)) {
    const cleared = await writeCurrentCAS(reconciled.checkout_root, reconciled.plan, "");
    if (!cleared.updated && cleared.current) {
      return currentPointerConflict(reconciled, "caller_current_changed", cleared.current, "caller");
    }
  }
  return reconciled;
}

// `git worktree remove` deletes ignored files without a word. What this engine puts into every
// worktree can be made again, and so can node_modules and a folder that its tool tagged as a cache
// (https://bford.info/cachedir/, Cargo's target among them); whether anything else can is for the
// caller to find out. Git names an ignored folder as a whole, but .agents holds the engine's own
// entries, so that one is read by file.
function ignoredFiles(target) {
  const list = (...args) => runGit(target, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", ...args], { trim: false }).split("\0").filter(Boolean);
  const own = /^\.agents\/(tasks|plans|state\/(current\.txt(\.(tmp|tx)-\d+-\d+)?|current\.lock\/.*|\.current\.lock\.tmp-.*))$/;
  const inAgents = list("--", ".agents").filter((path) => !own.test(path)).map((path) => path.replace(/^(\.agents\/[^/]+\/).*/s, "$1"));
  const tagged = (path) => {
    try { return readFileSync(join(target, path, "CACHEDIR.TAG"), "utf8").startsWith("Signature: 8a477f597d28d172789f06886806bc55"); }
    catch { return false; }
  };
  const cache = (path) => path.endsWith("/") && (/(^|\/)node_modules\/$/.test(path) || tagged(path));
  return [...list("--directory").filter((path) => !path.startsWith(".agents/") && !cache(path)), ...new Set(inAgents)];
}

export async function cancelProvisional({ root = process.cwd(), id }) {
  const main = mainCheckout(root);
  return withReservationLock(main, id, async ({ json, stage }) => {
    const { withLock } = await import("../skills/backlog/src/store.ts");
    return withLock(main, "cancelProvisional", async () => {
      const raw = await readText(json);
      if (!raw) return { removed: false, reason: "not_found" };
      const reservation = JSON.parse(raw);
      const owner = await findNonterminalPlanOwner(main, reservation.worktree);
      if (owner) return { removed: false, reason: "owned_by_plan", plan: owner };
      const target = resolve(main, reservation.worktree);
      const entry = listGitWorktrees(main).find((item) => samePath(item.path, target));
      // The worktree is already gone, so the reservation is all that is left to clean. The one
      // guard that does not depend on the worktree — durable plan ownership — has already run
      // above; the guards below (current pointer, dirty tree, commits) are all properties of a
      // directory that no longer exists, so there is nothing for them to inspect. Refusing here
      // would leave a reservation only a human could remove.
      if (!entry) {
        await unlink(stage).catch(() => {});
        await unlink(json).catch(() => {});
        return { removed: true, reason: "reservation_only" };
      }
      const pointer = (await readText(join(target, ".agents", "state", "current.txt"))).trim();
      if (pointer) return { removed: false, reason: "current", plan: pointer };
      const dirty = runGit(target, ["status", "--porcelain", "--untracked-files=normal"], { allowFailure: true });
      if (dirty) return { removed: false, reason: "dirty" };
      const files = await exists(target) ? ignoredFiles(target) : [];
      if (files.length) return { removed: false, reason: "ignored", files };
      const head = runGit(target, ["rev-parse", "HEAD"], { allowFailure: true });
      if (head && head !== (reservation.start_commit || reservation.base_commit)) return { removed: false, reason: "committed" };
      runGit(main, ["worktree", "remove", target]);
      await unlink(stage).catch(() => {});
      await unlink(json).catch(() => {});
      return { removed: true, reason: "cancelled" };
    });
  });
}

export async function pruneManagedWorktree({ root = process.cwd(), plan }) {
  if (!plan) throw new Error("terminal prune needs --plan");
  const main = mainCheckout(root);
  const { withLock } = await import("../skills/backlog/src/store.ts");
  return withLock(main, "pruneManagedWorktree", async () => {
    const loaded = await loadPlan(main, plan);
    if (!["done", "dropped"].includes(loaded.fields.status)) {
      throw new Error(`refusing to prune non-terminal plan ${plan} (${loaded.fields.status || "unknown"})`);
    }
    if (!loaded.fields.branch || !loaded.fields.worktree) throw new Error(`terminal plan has no worktree mapping: ${plan}`);
    const target = executionRootFor(main, loaded.fields);
    const branch = loaded.fields.branch;
    const owner = await findNonterminalPlanOwner(main, loaded.fields.worktree);
    if (owner) throw new Error(`refusing to prune worktree owned by non-terminal plan ${owner}`);
    const entry = listGitWorktrees(main).find((item) => samePath(item.path, target));
    if (!entry) return { removed: false, reason: "not_found" };
    if (entry.branch !== branch) throw new Error(`branch mismatch: expected ${branch}, found ${entry.branch}`);
    if (samePath(runGit(root, ["rev-parse", "--show-toplevel"]), target)) throw new Error("refusing to prune the caller's current worktree");
    return withCurrentLock(target, async (current) => {
      if (current) throw new Error(`refusing to prune a worktree with current pointer ${current}`);
      if (runGit(target, ["status", "--porcelain", "--untracked-files=normal"])) throw new Error("refusing to prune a dirty worktree");
      const ignored = ignoredFiles(target);
      if (ignored.length) {
        throw new Error(`refusing to prune a worktree with ignored files: ${ignored.join(", ")}; move out what a build cannot make again, delete the rest and prune again`);
      }
      runGit(main, ["worktree", "remove", target]);
      return { removed: true, branch, plan };
    });
  });
}

export async function validateManagedWorktrees(root = process.cwd(), { all = false } = {}) {
  const checkout = runGit(root, ["rev-parse", "--show-toplevel"]);
  const main = mainCheckout(root);
  return withReservationLock(main, "validate", async () => {
    const { withLock } = await import("../skills/backlog/src/store.ts");
    return withLock(main, "validateManagedWorktrees", async () => {
      const issues = [];
      const warnings = [];
      const reservations = [];
      const owners = new Map();
      const worktrees = listGitWorktrees(main);
      const current = (await readText(join(checkout, ".agents", "state", "current.txt"))).trim();
      const planEntries = [];
      const finished = [];
      if (all) {
        for (const dir of [".agents/plans", ".agents/plans/archive"]) {
          for (const file of (await readdir(join(main, dir)).catch(() => [])).filter((name) => name.endsWith(".md")).sort()) {
            planEntries.push({ rel: `${dir}/${file}`, markdown: await readText(join(main, dir, file)) });
          }
        }
      } else if (current) {
        try {
          const loaded = await loadPlan(main, current);
          planEntries.push({ rel: current, markdown: loaded.markdown });
        } catch (error) {
          issues.push({ code: "missing_current_plan", plan: current, detail: error.message });
        }
      }
      for (const { rel, markdown } of planEntries) {
        const fields = parseFrontmatter(markdown);
        if (!["draft", "active"].includes(fields.status)) {
          if (!all) issues.push({ code: "stale_current_plan", plan: rel, status: fields.status || null });
          else if (fields.worktree) finished.push({ rel, fields });
          continue;
        }
        if (!fields.base_branch || !/^[0-9a-f]{40}$/i.test(fields.base_commit || "") || !fields.branch || !fields.worktree) {
          issues.push({ code: "unmapped_plan", plan: rel });
          continue;
        }
        let target;
        try { target = executionRootFor(main, fields); }
        catch (error) {
          issues.push({ code: "invalid_plan_mapping", plan: rel, detail: error.message });
          continue;
        }
        const owner = owners.get(target);
        if (owner) issues.push({ code: "duplicate_worktree_owner", plan: rel, other: owner });
        else owners.set(target, rel);
        const entry = worktrees.find((item) => samePath(item.path, target));
        if (!entry) issues.push({ code: "missing_plan_worktree", plan: rel, worktree: fields.worktree });
        else if (entry.branch !== fields.branch) issues.push({ code: "plan_branch_mismatch", plan: rel, expected: fields.branch, actual: entry.branch });
      }

      // Not an issue: the branch may still wait for its merge, or carry other work by now.
      for (const { rel, fields } of finished) {
        const target = resolve(main, fields.worktree);
        const entry = worktrees.find((item) => samePath(item.path, target));
        if (!entry || owners.has(target)) continue;
        const warning = { plan: rel, status: fields.status || null, worktree: fields.worktree };
        if (entry.branch === fields.branch) warnings.push({ code: "finished_plan_worktree", ...warning });
        else warnings.push({ code: "finished_plan_worktree_reused", ...warning, expected: fields.branch, actual: entry.branch });
      }

      const reservationDir = join(main, ".agents", "worktree-reservations");
      const reservationFiles = await readdir(reservationDir).catch(() => []);
      const jsonFiles = reservationFiles.filter((name) => name.endsWith(".json"));
      const reservationIds = new Set(jsonFiles.map((name) => name.slice(0, -".json".length)));
      for (const file of jsonFiles) {
        const id = file.slice(0, -".json".length);
        let reservation;
        try { reservation = JSON.parse(await readText(join(reservationDir, file))); }
        catch (error) {
          issues.push({ code: "invalid_reservation", id, detail: error.message });
          continue;
        }
        let target;
        try { target = assertManagedTarget(main, resolve(main, reservation.worktree || "")); }
        catch (error) {
          issues.push({ code: "invalid_reservation_mapping", id, detail: error.message });
          continue;
        }
        const owner = await findNonterminalPlanOwner(main, reservation.worktree);
        if (owner) {
          issues.push({ code: "reservation_handoff_pending", id, plan: owner });
          reservations.push({ id, state: "owned_by_plan", plan: owner });
          continue;
        }
        const entry = worktrees.find((item) => samePath(item.path, target));
        if (!entry) {
          issues.push({ code: "abandoned_reservation_missing_worktree", id, worktree: reservation.worktree });
          reservations.push({ id, state: "missing_worktree" });
          continue;
        }
        if (entry.branch !== reservation.branch) {
          issues.push({ code: "abandoned_reservation_branch_mismatch", id, expected: reservation.branch, actual: entry.branch });
          reservations.push({ id, state: "branch_mismatch" });
          continue;
        }
        const pointer = (await readText(join(target, ".agents", "state", "current.txt"))).trim();
        const dirty = runGit(target, ["status", "--porcelain"], { allowFailure: true });
        const head = runGit(target, ["rev-parse", "HEAD"], { allowFailure: true });
        const expectedHead = reservation.start_commit || reservation.base_commit;
        const state = pointer ? "current" : dirty ? "dirty" : head !== expectedHead ? "committed" : "provisional";
        reservations.push({ id, state, worktree: reservation.worktree, branch: reservation.branch });
        if (state !== "provisional") issues.push({ code: `abandoned_reservation_${state}`, id, ...(pointer ? { plan: pointer } : {}) });

        if (reservation.stage_sha256) {
          const stage = join(reservationDir, `${id}.plan.md`);
          const staged = await readText(stage);
          if (!staged) issues.push({ code: "missing_reservation_stage", id });
          else if (createHash("sha256").update(staged).digest("hex") !== reservation.stage_sha256) {
            issues.push({ code: "reservation_stage_hash_mismatch", id });
          }
        }
      }
      for (const file of reservationFiles) {
        if (file.endsWith(".plan.md")) {
          const id = file.slice(0, -".plan.md".length);
          if (!reservationIds.has(id)) issues.push({ code: "orphan_reservation_stage", id, file });
        } else if (file.includes(".tmp-")) {
          issues.push({ code: "orphan_reservation_temp", file });
        }
      }
      return { ok: issues.length === 0, issues, warnings, reservations };
    });
  });
}

function parseArgs(argv) {
  const positionals = [];
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) positionals.push(argv[i]);
    else {
      const key = argv[i].slice(2).replace(/-/g, "_");
      const value = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
      options[key] = value;
    }
  }
  return { positionals, options };
}

export async function main(argv = process.argv.slice(2)) {
  const [command] = argv;
  const { options } = parseArgs(argv.slice(1));
  const root = options.root || process.cwd();
  const sessionTool = options.tool || process.env.PM_SESSION_TOOL;
  const sessionId = options.session_id === undefined ? process.env.PM_SESSION_ID : options.session_id;
  let result;
  if (command === "resolve-current") result = await resolveCurrent(root);
  else if (command === "resolve-plan") result = await resolvePlan({ root, plan: options.plan });
  else if (command === "bind-session") result = await bindSession({ root, tool: sessionTool, sessionId, plan: options.plan, storeRoot: options.store_root });
  else if (command === "resolve-session") result = await resolveSession({ root, tool: sessionTool, sessionId, storeRoot: options.store_root });
  else if (command === "ensure-session") result = await ensureSession({ root, tool: sessionTool, sessionId, storeRoot: options.store_root });
  else if (command === "unbind-session") result = await unbindSession({ root, tool: sessionTool, sessionId, storeRoot: options.store_root });
  else if (command === "ensure") result = await ensureManagedWorktree({ root, id: options.id, base: options.base, baseCommit: options.base_commit, start: options.start, branch: options.branch, worktree: options.path });
  else if (command === "ensure-current") result = await ensureCurrent({ root });
  else if (command === "assert-root") result = await assertPlanRoot({ root, plan: options.plan });
  else if (command === "sync-state") result = await syncPlanState({ root, plan: options.plan });
  else if (command === "cancel-provisional") result = await cancelProvisional({ root, id: options.id });
  else if (command === "stage-plan") {
    if (!options.id || !options.input) throw new Error("stage-plan needs --id and --input");
    // Descriptor 0 is the only spelling of standard input that Windows can open.
    const fromStdin = options.input === "-" || options.input === "/dev/stdin";
    const content = fromStdin ? readFileSync(0, "utf8") : await readFile(resolve(options.input), "utf8");
    result = await stagePlan({ root, id: options.id, content });
  }
  else if (command === "validate") result = await validateManagedWorktrees(root, { all: Boolean(options.all) });
  else if (command === "prune" && options.provisional) {
    if (!options.id) throw new Error("provisional prune needs --id");
    result = await cancelProvisional({ root, id: options.id });
  }
  else if (command === "prune") result = await pruneManagedWorktree({ root, plan: options.plan });
  else throw new Error(`unknown command '${command || ""}'`);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

const canonicalEntrypoint = async (path) => realpath(path).catch(() => resolve(path));

if (process.argv[1]
  && await canonicalEntrypoint(fileURLToPath(import.meta.url)) === await canonicalEntrypoint(resolve(process.argv[1]))) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
