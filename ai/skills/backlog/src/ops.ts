// ops.ts — deterministic atomic lifecycle transitions on top of store.ts.
// Every mutating op runs under the repo lock; illegal transitions throw OpError.
// The CLI (cli.ts), design and retro all go through these — nothing
// hand-edits markdown. Internal _impl helpers assume the lock is already held;
// public ops wrap them in withLock so composites reuse one lock (no re-entrancy).
import { readdir, mkdir, rename, stat, unlink } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { createHash } from "node:crypto";
import { join as pathJoin, basename as pathBasename } from "node:path";
import {
  type Block, type Orphan, parseBlocks, serializeBlocks, getField, setField,
  parseFrontmatter, serializeFrontmatter, getFmField, inPmLoop, parseIdList,
  taskDir, taskFile, tasksDir, inboxPath, withLock, readStamped, writeCAS,
} from "./store.ts";
import { section } from "./join.ts";
import { makeTarget, regularDescriptor, runTransaction as runTransactionRaw, type TransactionOptions, type TransactionTarget } from "./transaction.ts";
import {
  listGitWorktrees,
  mainCheckout,
  readCurrentLocked,
  readReservation,
  withCurrentLocks,
  withReservationLock,
  writeCurrentCAS,
} from "../../../lib/worktree.mjs";

export class OpError extends Error {}

const PRIORITIES = new Set(["P0", "P1", "P2", "P3"]);
const TASK_KEY = /^[A-Z0-9_-]+$/;
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// RegExp.prototype.test coerces its argument with String(), so KEBAB.test(undefined) tests the
// string "undefined" and passes — as do null, true, and 12. That is how `- **undefined**` was
// written twice. Check the type before the pattern; a bare KEBAB.test is not a string guard.
function assertItemId(id: unknown, label: string): asserts id is string {
  if (typeof id !== "string") throw new OpError(`${label} must be a string (got ${id === null ? "null" : typeof id})`);
  if (!KEBAB.test(id)) throw new OpError(`${label} '${id}' is not kebab-case`);
}

export interface ItemInput { owner?: string; id: string; title: string; priority?: string; order?: string; note?: string; plan?: string; }
export interface Deferred { id: string; title: string; priority?: string; order?: string; note?: string; }
export interface MemoryInput { title: string; note?: string; date?: string; }

const today = () => new Date().toISOString().slice(0, 10);
const archiveDir = (root: string) => pathJoin(tasksDir(root), "archive");
const statePath = (root: string, name: string) => pathJoin(root, ".agents", "state", name);

async function exists(p: string): Promise<boolean> { return stat(p).then(() => true).catch(() => false); }

async function loadBlocks(path: string): Promise<{ title: string; blocks: Block[] }> {
  const s = await readStamped(path);
  return s ? parseBlocks(s.content) : { title: "", blocks: [] };
}

// ── D9: never overwrite content the parser did not understand ──
// serializeBlocks writes back only the parsed model, so rewriting a document that carries
// orphans destroys them. Every writer passes through here; scan-only loaders (reservedIds,
// planInUse, assertNoOtherOwners) and the read paths in join/validate stay lenient so
// a damaged store remains browsable and diagnosable while that one document is unwritable.
function orphanRefusal(path: string, orphans: Orphan[]): OpError {
  // Transaction paths use forward slashes everywhere; a native Windows path uses backslashes.
  const where = path.split(/[\\/]/).slice(-2).join("/");
  const clip = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}...` : s);
  const at = orphans.length === 1
    ? `line ${orphans[0].line} holds`
    : `lines ${orphans.map((o) => o.line).join(", ")} hold`;
  return new OpError(
    `refusing to write ${where}: ${at} content outside any item block and this write would destroy it ` +
    `(first: ${JSON.stringify(clip(orphans[0].text))}). Run 'pm validate' for the full list, repair the file by hand, then retry.`,
  );
}

// Preflight for one document. Returns the bytes to write so a caller can render and verify
// every document before issuing the first write (D7).
async function renderChecked(path: string, title: string, blocks: Block[]): Promise<{ path: string; content: string }> {
  const s = await readStamped(path);
  if (s) {
    const { orphans } = parseBlocks(s.content);
    if (orphans.length) throw orphanRefusal(path, orphans);
  }
  return { path, content: serializeBlocks(title, blocks) }; // serializeBlocks throws on an unrepresentable model
}

async function writeBlocks(path: string, title: string, blocks: Block[]): Promise<void> {
  const { content } = await renderChecked(path, title, blocks);
  await writeCAS(path, content, null); // serialized by the lock
}

// Multi-document write: render and check EVERY document before the first write, so a refusal
// can never half-apply an operation (D7).
async function writeBlocksAll(docs: { path: string; title: string; blocks: Block[] }[]): Promise<void> {
  const rendered = await Promise.all(docs.map((d) => renderChecked(d.path, d.title, d.blocks)));
  for (const r of rendered) await writeCAS(r.path, r.content, null);
}

// D9 for transaction targets. makeTarget captures `before` with its own read, and
// runTransaction enforces only `current === target.before`, so checking the file separately
// beforehand is a TOCTOU hole: orphans appearing between the check and the capture would
// become the accepted snapshot and be overwritten with every precondition passing. Validate
// the exact bytes the precondition pins, before the journal is created.
// Shadowing the import means every transaction in this module is checked; no call site can
// forget it, and a future one gets the guard for free.
async function runTransaction(
  root: string,
  operation: string,
  targets: TransactionTarget[],
  opts: TransactionOptions = {},
): Promise<{ id: string; applied: number }> {
  assertTargetsWritable(targets);
  return runTransactionRaw(root, operation, targets, opts);
}

const BLOCK_DOCS = new Set(["backlog.md", "closed.md", "memory.md", "_inbox.md"]);
function assertTargetsWritable(targets: TransactionTarget[]): void {
  for (const target of targets) {
    // Transaction paths use forward slashes on every platform.
    if (!BLOCK_DOCS.has(pathBasename(target.path))) continue; // plans/pointers are not block grammar
    const before = target.before as { type: string; content?: string };
    if (before?.type !== "regular" || !before.content) continue; // absent or symlink: nothing to lose
    const { orphans } = parseBlocks(Buffer.from(before.content, "base64").toString("utf-8"));
    if (orphans.length) throw orphanRefusal(target.path, orphans);
  }
}

function setFm(fields: [string, string][], key: string, val: string): void {
  const k = key.toLowerCase();
  for (const f of fields) if (f[0].toLowerCase() === k) { f[1] = val; return; }
  fields.push([key, val]);
}

// Shared Order policy: a positive-integer string (no lossy parse). Used by reorder, add, and complete's deferred items.
function assertOrder(s: string): void {
  if (!/^[1-9]\d*$/.test(s)) throw new OpError(`order must be a positive integer (got '${s}')`);
}

function setOwner(item: Block, owner: string): void {
  if (owner === "-") {
    item.fields = item.fields.filter(([key]) => key.toLowerCase() !== "owner");
    return;
  }
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(owner)) throw new OpError("owner must be a session name");
  setField(item, "Owner", owner);
}

function backlogBlock(it: ItemInput, status: string): Block {
  const b: Block = { id: it.id, title: it.title, fields: [] };
  setField(b, "Priority", it.priority && PRIORITIES.has(it.priority) ? it.priority : "P2");
  setField(b, "Status", status);
  if (it.order !== undefined) { assertOrder(it.order); setField(b, "Order", it.order); }
  setField(b, "Plan", it.plan ?? "-");
  setField(b, "Note", it.note ?? "");
  if (it.owner !== undefined) setOwner(b, it.owner);
  return b;
}

// ── directory scans ──
async function listTaskKeys(root: string): Promise<string[]> {
  const ents: Dirent[] = await readdir(tasksDir(root), { withFileTypes: true }).catch(() => []);
  return ents.filter((e) => e.isDirectory() && TASK_KEY.test(e.name)).map((e) => e.name);
}
async function listArchiveKeys(root: string): Promise<string[]> {
  const ents: Dirent[] = await readdir(archiveDir(root), { withFileTypes: true }).catch(() => []);
  return ents.filter((e) => e.isDirectory()).map((e) => e.name);
}

// every id ever used (backlog + closed) across active tasks + inbox + archive.
async function reservedIdsImpl(root: string): Promise<Set<string>> {
  const ids = new Set<string>();
  const add = (bs: Block[]) => bs.forEach((b) => ids.add(b.id));
  add((await loadBlocks(inboxPath(root))).blocks);
  for (const key of await listTaskKeys(root)) {
    add((await loadBlocks(taskFile(root, key, "backlog.md"))).blocks);
    add((await loadBlocks(taskFile(root, key, "closed.md"))).blocks);
  }
  for (const key of await listArchiveKeys(root)) {
    add((await loadBlocks(pathJoin(archiveDir(root), key, "backlog.md"))).blocks);
    add((await loadBlocks(pathJoin(archiveDir(root), key, "closed.md"))).blocks);
  }
  return ids;
}

async function planInUse(root: string, planPath: string): Promise<boolean> {
  const scan = async (dir: string, keys: string[]) => {
    for (const key of keys) for (const f of ["backlog.md", "closed.md"]) {
      const { blocks } = await loadBlocks(pathJoin(dir, key, f));
      if (blocks.some((b) => getField(b, "Plan") === planPath)) return true;
    }
    return false;
  };
  return (await scan(tasksDir(root), await listTaskKeys(root))) || (await scan(archiveDir(root), await listArchiveKeys(root)));
}

async function assertNoOtherOwners(
  root: string,
  targetPath: string,
  targetIndex: number,
  id: string,
  planPath: string,
): Promise<void> {
  const normalizedTarget = pathJoin(targetPath);
  const scan = async (path: string) => {
    const { blocks } = await loadBlocks(path);
    for (let index = 0; index < blocks.length; index++) {
      if (pathJoin(path) === normalizedTarget && index === targetIndex) continue;
      const block = blocks[index];
      if (block.id === id) throw new OpError(`duplicate id owner for '${id}': ${path}`);
      if (getField(block, "Plan") === planPath) throw new OpError(`plan '${planPath}' already linked (duplicate plan owner): ${path}`);
    }
  };
  await scan(inboxPath(root));
  for (const key of await listTaskKeys(root)) {
    await scan(taskFile(root, key, "backlog.md"));
    await scan(taskFile(root, key, "closed.md"));
  }
  for (const key of await listArchiveKeys(root)) {
    await scan(pathJoin(archiveDir(root), key, "backlog.md"));
    await scan(pathJoin(archiveDir(root), key, "closed.md"));
  }
}

// Dependency edges (id → DependsOn targets) over every active task's backlog. Closed items carry
// no DependsOn (dropped on close), so the dependency graph is backlog-only.
async function backlogDepGraph(root: string): Promise<Map<string, string[]>> {
  const g = new Map<string, string[]>();
  for (const key of await listTaskKeys(root)) {
    for (const b of (await loadBlocks(taskFile(root, key, "backlog.md"))).blocks) g.set(b.id, parseIdList(getField(b, "DependsOn")));
  }
  return g;
}
// Can `from` reach `target` by following DependsOn edges? DFS with a visited guard (the pre-existing
// graph is acyclic by C15, but the guard also makes this safe on a corrupt cyclic graph).
function reaches(g: Map<string, string[]>, from: string, target: string): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const n = stack.pop()!;
    if (n === target) return true;
    if (seen.has(n)) continue;
    seen.add(n);
    for (const t of g.get(n) ?? []) stack.push(t);
  }
  return false;
}

// ── pointers ──
async function readState(root: string, name: string): Promise<string> {
  const s = await readStamped(statePath(root, name));
  return s ? s.content.trim() : "";
}

function canonicalOperationRoot(root: string): string {
  try { return mainCheckout(root); }
  catch { return root; }
}

function completionCheckouts(root: string): string[] {
  let checkouts: string[];
  try { checkouts = listGitWorktrees(root).map((entry: { path: string }) => entry.path); }
  catch { checkouts = [root]; }
  return checkouts;
}

async function completionCurrentTargets(transactionRoot: string, checkouts: string[], planPath: string): Promise<TransactionTarget[]> {
  const targets: TransactionTarget[] = [];
  for (const checkout of checkouts) {
    const current = await readState(checkout, "current.txt");
    if (current === planPath) {
      targets.push(await makeTarget(transactionRoot, statePath(checkout, "current.txt"), regularDescriptor("")));
    }
  }
  return targets;
}

// ── task meta ──
async function loadTaskMeta(root: string, key: string): Promise<{ fields: [string, string][]; body: string } | null> {
  const s = await readStamped(taskFile(root, key, "task.md"));
  return s ? parseFrontmatter(s.content) : null;
}
async function writeTaskMeta(root: string, key: string, fields: [string, string][], body: string, nowDate: string): Promise<void> {
  setFm(fields, "updated", nowDate);
  await writeCAS(taskFile(root, key, "task.md"), serializeFrontmatter(fields, body), null);
}
// The task.md of a done task made active again, or null when the task is not done.
async function reopenedTaskMeta(root: string, key: string, nowDate: string): Promise<string | null> {
  const meta = await loadTaskMeta(root, key);
  if (!meta || getFmField(meta.fields, "status") !== "done") return null;
  setFm(meta.fields, "status", "active");
  setFm(meta.fields, "updated", nowDate);
  return serializeFrontmatter(meta.fields, meta.body);
}
async function reopenIfDone(root: string, key: string, nowDate: string): Promise<void> {
  const reopened = await reopenedTaskMeta(root, key, nowDate);
  if (reopened !== null) await writeCAS(taskFile(root, key, "task.md"), reopened, null);
}
async function assertActiveTask(root: string, key: string): Promise<void> {
  if (await exists(pathJoin(archiveDir(root), key))) throw new OpError(`task '${key}' is archived; restore it first`);
  if (!(await exists(taskFile(root, key, "task.md")))) throw new OpError(`task '${key}' does not exist`);
}

// ── transitions (impl: lock already held) ──
async function _taskCreate(root: string, key: string, title: string, nowDate: string): Promise<void> {
  if (!TASK_KEY.test(key)) throw new OpError(`task key '${key}' violates ^[A-Z0-9_-]+$`);
  if (await exists(taskFile(root, key, "task.md"))) throw new OpError(`task '${key}' already exists`);
  if (await exists(pathJoin(archiveDir(root), key))) throw new OpError(`task '${key}' exists in archive; restore it`);
  await mkdir(taskDir(root, key), { recursive: true });
  const fm: [string, string][] = [["key", key], ["title", title], ["status", "active"], ["created", nowDate], ["updated", nowDate]];
  await writeCAS(taskFile(root, key, "task.md"), serializeFrontmatter(fm, `# ${key} — ${title}\n`), null);
  await writeBlocks(taskFile(root, key, "backlog.md"), `${key} — Backlog`, []);
  await writeBlocks(taskFile(root, key, "closed.md"), `${key} — Closed`, []);
}

async function _itemAdd(root: string, target: { task: string } | { inbox: true }, it: ItemInput, nowDate: string): Promise<void> {
  assertItemId(it.id, "item id");
  if ((await reservedIdsImpl(root)).has(it.id)) throw new OpError(`id '${it.id}' already used (reserved, no reuse)`);
  if ("inbox" in target) {
    const f = await loadBlocks(inboxPath(root));
    f.blocks.push(backlogBlock({ ...it, plan: undefined }, "open"));
    await writeBlocks(inboxPath(root), f.title || "_INBOX — Inbox", f.blocks);
    return;
  }
  await assertActiveTask(root, target.task);
  if (it.plan && it.plan !== "-" && (await planInUse(root, it.plan))) throw new OpError(`plan '${it.plan}' already linked (1:1)`);
  const f = await loadBlocks(taskFile(root, target.task, "backlog.md"));
  f.blocks.push(backlogBlock(it, it.plan && it.plan !== "-" ? "draft" : "open"));
  await writeBlocks(taskFile(root, target.task, "backlog.md"), f.title || `${target.task} — Backlog`, f.blocks);
  await reopenIfDone(root, target.task, nowDate);
}

function findItem(blocks: Block[], id: string): Block | undefined { return blocks.find((b) => b.id === id); }

// '-' clears the link. An unfinished plan keeps its item: once the link is cleared or replaced,
// closing the item would leave that plan draft or active.
async function _itemSetPlan(root: string, key: string, id: string, planPath: string): Promise<void> {
  await assertActiveTask(root, key);
  const clear = planPath === "-";
  if (!clear && (await planInUse(root, planPath))) throw new OpError(`plan '${planPath}' already linked (1:1)`);
  const f = await loadBlocks(taskFile(root, key, "backlog.md"));
  const it = findItem(f.blocks, id);
  if (!it) throw new OpError(`item '${id}' not in ${key} backlog`);
  const linked = getField(it, "Plan") ?? "-";
  const plan = linked === "-" ? null : await readStamped(pathJoin(root, linked));
  const status = plan && getFmField(parseFrontmatter(plan.content).fields, "status");
  if (status === "draft" || status === "active") {
    throw new OpError(`item '${id}' keeps its plan ${linked}, which is still ${status}; end both with 'pm complete ${key} ${id} --plan ${linked} --status dropped --reason "<why it stopped>"', or with '--status done' when the work is finished`);
  }
  setField(it, "Plan", planPath);
  setField(it, "Status", clear ? "open" : "draft");
  await writeBlocks(taskFile(root, key, "backlog.md"), f.title, f.blocks);
}

// The note and title setters write through writeBlocks, so serializeBlocks refuses anything that
// cannot round-trip (newline, U+2028/9) before a byte lands; no separate character rule is
// re-derived here.
async function _itemSetNote(root: string, key: string, id: string, note: string): Promise<void> {
  await assertActiveTask(root, key);
  const f = await loadBlocks(taskFile(root, key, "backlog.md"));
  const it = findItem(f.blocks, id);
  if (!it) throw new OpError(`item '${id}' not in ${key} backlog`);
  // '-' clears, as in depend/reorder. An empty Note is what backlogBlock writes when none is
  // given, so clearing keeps the field rather than removing it — one encoding of one state.
  setField(it, "Note", note === "-" ? "" : note);
  await writeBlocks(taskFile(root, key, "backlog.md"), f.title, f.blocks);
}

// The title lives in the block header (`- **id** — title`), not in a field, so this cannot reuse
// setField. store.ts renders a bare `- **id**` when the title is empty, which is what '-' means.
async function _itemSetTitle(root: string, key: string, id: string, title: string): Promise<void> {
  await assertActiveTask(root, key);
  const f = await loadBlocks(taskFile(root, key, "backlog.md"));
  const it = findItem(f.blocks, id);
  if (!it) throw new OpError(`item '${id}' not in ${key} backlog`);
  it.title = title === "-" ? "" : title;
  await writeBlocks(taskFile(root, key, "backlog.md"), f.title, f.blocks);
}

async function _itemSetPriority(root: string, key: string, id: string, priority: string): Promise<void> {
  await assertActiveTask(root, key);
  if (!PRIORITIES.has(priority)) throw new OpError(`priority must be one of P0|P1|P2|P3 (got '${priority}')`);
  const f = await loadBlocks(taskFile(root, key, "backlog.md"));
  const it = findItem(f.blocks, id);
  if (!it) throw new OpError(`item '${id}' not in ${key} backlog`);
  setField(it, "Priority", priority);
  await writeBlocks(taskFile(root, key, "backlog.md"), f.title, f.blocks);
}

async function _itemSetOrder(root: string, key: string, id: string, order: string): Promise<void> {
  await assertActiveTask(root, key);
  // '-' clears, mirroring depend's csv|- argument. Handled BEFORE assertOrder so the
  // positive-integer contract for real values is untouched. Clearing removes the field rather
  // than storing 0: absent and 0 already mean the same thing to join/C10, and a second encoding
  // of one state is what lets those two disagree later. Without this, escaping an earlier-Order
  // block required expunge + re-add, which discards the item's other fields.
  const clear = order === "-";
  if (!clear) assertOrder(order); // shared positive-integer-string policy (no lossy parseInt: 1.5/1abc/1e2 rejected)
  const f = await loadBlocks(taskFile(root, key, "backlog.md"));
  const it = findItem(f.blocks, id);
  if (!it) throw new OpError(`item '${id}' not in ${key} backlog`);
  if (clear) it.fields = it.fields.filter(([k]) => k.toLowerCase() !== "order");
  else setField(it, "Order", order);
  await writeBlocks(taskFile(root, key, "backlog.md"), f.title, f.blocks);
}

// Set an item's DependsOn edges (comma id list). deps=[] (or "-" from the CLI) clears the field.
// Preflight — ALL checks before any write (ops all-or-nothing): trim+dedup → subject is a backlog
// item → no self-dep → each target is a reserved id (typo guard; closed/inbox/archive ids are
// legal but non-blocking) → no cycle (no target may already reach the subject via the backlog
// dependency graph). Cross-task targets are allowed.
async function _itemSetDeps(root: string, key: string, id: string, deps: string[]): Promise<void> {
  await assertActiveTask(root, key);
  const targets = parseIdList(deps.join(",")); // trim + de-dup, first-occurrence order; ["-"] ⇒ []
  const f = await loadBlocks(taskFile(root, key, "backlog.md"));
  const it = findItem(f.blocks, id);
  if (!it) throw new OpError(`item '${id}' not in ${key} backlog`);
  if (targets.includes(id)) throw new OpError(`item '${id}' cannot depend on itself`);
  const reserved = await reservedIdsImpl(root);
  for (const t of targets) if (!reserved.has(t)) throw new OpError(`DependsOn target '${t}' is not a known item id`);
  const g = await backlogDepGraph(root);
  g.set(id, []); // drop the subject's OLD edges; a new edge cycles iff a target already reaches the subject
  for (const t of targets) if (reaches(g, t, id)) throw new OpError(`DependsOn '${t}' would create a dependency cycle back to '${id}'`);
  if (targets.length) setField(it, "DependsOn", targets.join(", "));
  else it.fields = it.fields.filter(([k]) => k.toLowerCase() !== "dependson"); // clear
  await writeBlocks(taskFile(root, key, "backlog.md"), f.title, f.blocks);
}

async function _itemClose(root: string, key: string, id: string, o: { status: "done" | "dropped"; reason?: string; closedDate: string }): Promise<void> {
  if (o.status !== "done" && o.status !== "dropped") throw new OpError(`close status must be 'done' or 'dropped' (got '${o.status}')`);
  const bl = await loadBlocks(taskFile(root, key, "backlog.md"));
  const idx = bl.blocks.findIndex((b) => b.id === id);
  if (idx < 0) throw new OpError(`item '${id}' not in ${key} backlog`);
  const it = bl.blocks[idx];
  const plan = getField(it, "Plan") ?? "-";
  // Closing only the item would leave its plan draft or active with no open item behind it.
  if (plan && plan !== "-") throw new OpError(`item '${id}' has the plan ${plan}; close both with 'pm complete ${key} ${id} --plan ${plan} --status ${o.status}${o.status === "dropped" ? ' --reason "<why it stopped>"' : ""}'`);
  // Without a plan the reason is the only record of what was done or why it stopped.
  if (!o.reason?.trim()) throw new OpError(`closing '${id}' as ${o.status} needs --reason "<${o.status === "done" ? "what was done" : "why it stopped"}>"`);
  bl.blocks.splice(idx, 1);
  const cl = await loadBlocks(taskFile(root, key, "closed.md"));
  const cb: Block = { id, title: it.title, fields: [] };
  setField(cb, "Status", o.status);
  setField(cb, "Plan", "-");
  setField(cb, "Reason", o.reason);
  setField(cb, "Closed", o.closedDate);
  setField(cb, "ClosedSource", "op");
  cl.blocks.unshift(cb); // newest first
  // Both documents render and check before either is written: a rejection here must not
  // leave the item removed from the backlog and absent from closed (D7).
  await writeBlocksAll([
    { path: taskFile(root, key, "backlog.md"), title: bl.title, blocks: bl.blocks },
    { path: taskFile(root, key, "closed.md"), title: cl.title, blocks: cl.blocks },
  ]);
}

// Erase a write that should never have existed. Unlike close/drop this leaves NO tombstone and
// releases the id, because the item never happened — a tombstone would record a typo as project
// history and burn a real id forever. Not a lifecycle transition; see SKILL.md.
async function _itemExpunge(root: string, key: string, id: string, force: boolean): Promise<void> {
  const inbox = key === "_INBOX";
  // Runs BEFORE the document scan, and not merely for tidiness: afterwards the code can no
  // longer tell "archived" from "genuinely absent", so an archived key would be reported as a
  // missing item — the opposite of the truth, since the item exists, its id stays reserved, and
  // restore → expunge → archive removes it. _INBOX is a pseudo-key, not a task dir, so it skips.
  if (!inbox) await assertActiveTask(root, key);
  const docs = inbox
    ? [{ path: inboxPath(root), fallback: "_INBOX — Inbox" }]
    : [
        { path: taskFile(root, key, "backlog.md"), fallback: `${key} — Backlog` },
        { path: taskFile(root, key, "closed.md"), fallback: `${key} — Closed` },
      ];

  // ── preflight: every check before any write ──
  let hit: { path: string; fallback: string; title: string; blocks: Block[]; block: Block } | null = null;
  for (const d of docs) {
    const f = await loadBlocks(d.path);
    const block = findItem(f.blocks, id);
    if (block) { hit = { ...d, title: f.title, blocks: f.blocks, block }; break; }
  }
  // (a) the item must exist
  if (!hit) throw new OpError(`item '${id}' not found in ${key}`);

  // (b) a plan that still exists means real work — complete is the verb for that.
  // The recorded path alone is not enough: archivePlans renames the plan into plans/archive/
  // BEFORE rewriting this pointer (archive.ts), so a crash in that window leaves a completed
  // item pointing at a path that no longer exists. Test the archive basename too, exactly as
  // archive.ts's own recovery scan does, or expunge would erase real history.
  const plan = getField(hit.block, "Plan");
  if (!force && plan && plan !== "-") {
    const archived = pathJoin(root, ".agents", "plans", "archive", pathBasename(plan));
    if (await exists(pathJoin(root, plan))) throw new OpError(`'${id}' links live plan '${plan}' — expunge erases history; use complete (or --force)`);
    if (await exists(archived)) throw new OpError(`'${id}' links plan '${plan}', archived at '.agents/plans/archive/${pathBasename(plan)}' with a stale pointer — recover it (run 'pm archive-plans') before expunging (or --force)`);
  }

  // (c) never strand a DependsOn edge (C14). --force does not relax this: the damage would
  // land on a DIFFERENT item than the one being repaired.
  const dependents: string[] = [];
  for (const [subject, targets] of await backlogDepGraph(root)) {
    if (subject !== id && targets.includes(id)) dependents.push(subject);
  }
  if (dependents.length) throw new OpError(`'${id}' is a DependsOn target of ${dependents.join(", ")} — clear those edges first`);

  hit.blocks.splice(hit.blocks.indexOf(hit.block), 1);
  await writeBlocks(hit.path, hit.title || hit.fallback, hit.blocks);
}

async function _harvestPreflight(root: string, deferred: Deferred[]): Promise<void> {
  const reserved = await reservedIdsImpl(root);
  const seen = new Set<string>();
  for (const d of deferred) {
    assertItemId(d.id, "deferred id");
    if (reserved.has(d.id) || seen.has(d.id)) throw new OpError(`deferred id '${d.id}' collides — aborting whole harvest`);
    if (d.order !== undefined) assertOrder(d.order); // before any write: backlogBlock would throw halfway through
    seen.add(d.id);
  }
}

async function _triage(root: string, id: string, toKey: string): Promise<void> {
  await assertActiveTask(root, toKey);
  const inbox = await loadBlocks(inboxPath(root));
  const idx = inbox.blocks.findIndex((b) => b.id === id);
  if (idx < 0) throw new OpError(`item '${id}' not in inbox`);
  const [it] = inbox.blocks.splice(idx, 1);
  const bl = await loadBlocks(taskFile(root, toKey, "backlog.md"));
  bl.blocks.push(it);
  // Both render and check before either is written, so a rejection cannot drop the item
  // from the inbox without landing it in the destination backlog (D7).
  await writeBlocksAll([
    { path: inboxPath(root), title: inbox.title || "_INBOX — Inbox", blocks: inbox.blocks },
    { path: taskFile(root, toKey, "backlog.md"), title: bl.title || `${toKey} — Backlog`, blocks: bl.blocks },
  ]);
  await reopenIfDone(root, toKey, today());
}

// Replace only the `status:` line inside the frontmatter block and keep the rest verbatim: a
// parse→serialize round-trip would drop multi-line values such as design's `files_affected:`
// list, since the frontmatter parser handles only `key: value` scalars.
function planContentWithStatus(content: string, status: string): string {
  const fm = content.match(/^(---\n)([\s\S]*?\n)(---\n?)/);
  if (!fm) throw new OpError("plan has no frontmatter");
  const block = /^status:.*$/m.test(fm[2])
    ? fm[2].replace(/^status:.*$/m, `status: ${status}`)
    : `status: ${status}\n${fm[2]}`;
  return fm[1] + block + fm[3] + content.slice(fm[0].length);
}

async function _approvePlanAndItem(root: string, key: string, id: string, transaction: TransactionOptions = {}): Promise<void> {
  const backlogPath = taskFile(root, key, "backlog.md");
  const backlogStamped = await readStamped(backlogPath);
  if (!backlogStamped) throw new OpError(`task '${key}' has no backlog`);
  const backlog = parseBlocks(backlogStamped.content);
  const item = findItem(backlog.blocks, id);
  if (!item) throw new OpError(`item '${id}' not in ${key} backlog`);
  const planRel = getField(item, "Plan") ?? "-";
  if (planRel === "-") throw new OpError(`item '${id}' has no plan`);
  const planStamped = await readStamped(pathJoin(root, planRel));
  if (!planStamped) throw new OpError(`plan not found: ${planRel}`);
  const planStatus = getFmField(parseFrontmatter(planStamped.content).fields, "status");
  if (planStatus !== "draft" && planStatus !== "active") throw new OpError(`plan status '${planStatus}' cannot be approved`);
  setField(item, "Status", "active");
  const targets = [
    await makeTarget(root, pathJoin(root, planRel), regularDescriptor(planContentWithStatus(planStamped.content, "active"))),
    await makeTarget(root, backlogPath, regularDescriptor(serializeBlocks(backlog.title, backlog.blocks))),
  ];
  await runTransaction(root, "approve-plan", targets, transaction);
}

async function _setStandalonePlanStatus(
  root: string,
  planRel: string,
  status: "active" | "done" | "dropped",
  transaction: TransactionOptions = {},
  pointerTargets: TransactionTarget[] = [],
): Promise<void> {
  const path = pathJoin(root, planRel);
  const stamped = await readStamped(path);
  if (!stamped) throw new OpError(`plan not found: ${planRel}`);
  const fm = parseFrontmatter(stamped.content).fields;
  if (inPmLoop(fm)) throw new OpError(`plan ${planRel} is not standalone: it has no 'pm_loop: false', so approve or complete its backlog item`);
  await runTransaction(root, `standalone-${status}`, [
    await makeTarget(root, path, regularDescriptor(planContentWithStatus(stamped.content, status))),
    ...pointerTargets,
  ], transaction);
}

// ── public ops (each takes the lock; composites reuse one lock) ──
type LockOpts = { retries?: number; retryMs?: number; transaction?: TransactionOptions };

export const selectPlan = (root: string, planPath: string, o: LockOpts = {}) => {
  const main = mainCheckout(root);
  return withLock(main, "selectPlan", async () => {
    const stamped = await readStamped(pathJoin(main, planPath));
    if (!stamped) throw new OpError(`plan not found: ${planPath}`);
    const fields = parseFrontmatter(stamped.content).fields;
    const status = getFmField(fields, "status") ?? "";
    if (status !== "draft" && status !== "active") {
      return { selected: false as const, reason: `plan is not selectable: ${status || "missing"}` };
    }
    const worktree = getFmField(fields, "worktree");
    const branch = getFmField(fields, "branch");
    if (!worktree || !branch) throw new OpError(`plan has no worktree mapping: ${planPath}`);
    const targetRoot = pathJoin(main, worktree);
    const targetEntry = listGitWorktrees(main).find((entry: { path: string; branch: string }) => pathJoin(entry.path) === pathJoin(targetRoot));
    if (!targetEntry || targetEntry.branch !== branch) throw new OpError(`mapped worktree/branch is unavailable: ${worktree} (${branch})`);

    return withCurrentLocks([main, targetRoot], async () => {
      const targetObserved = await readCurrentLocked(targetRoot);
      if (targetObserved && targetObserved !== planPath) {
        const other = await readStamped(pathJoin(main, targetObserved));
        const otherStatus = other ? getFmField(parseFrontmatter(other.content).fields, "status") : "";
        if (otherStatus === "draft" || otherStatus === "active") {
          return { selected: false as const, reason: `selection conflict: ${targetObserved}` };
        }
      }
      const mainObserved = await readCurrentLocked(main);
      const targets = [
        await makeTarget(main, statePath(targetRoot, "current.txt"), regularDescriptor(`${planPath}\n`)),
        await makeTarget(main, statePath(main, "current.txt"), regularDescriptor(`${planPath}\n`)),
      ];
      try {
        await runTransaction(main, "select-plan", targets, o.transaction);
      } catch (error: any) {
        if (!String(error?.message || "").startsWith("transaction precondition failed")) throw error;
        const targetCurrent = await readCurrentLocked(targetRoot);
        const mainCurrent = await readCurrentLocked(main);
        const current = targetCurrent !== targetObserved ? targetCurrent : mainCurrent !== mainObserved ? mainCurrent : "";
        return { selected: false as const, reason: `selection conflict: ${current || "pointer changed"}` };
      }
      return { selected: true as const };
    });
  }, o);
};

export const taskCreate = (root: string, key: string, title: string, o: { nowDate?: string } & LockOpts = {}) =>
  withLock(root, "taskCreate", () => _taskCreate(root, key, title, o.nowDate ?? today()), o);

export const taskDone = (root: string, key: string, o: { nowDate?: string } & LockOpts = {}) =>
  withLock(root, "taskDone", async () => {
    const meta = await loadTaskMeta(root, key);
    if (!meta) throw new OpError(`task '${key}' does not exist`);
    const open = (await loadBlocks(taskFile(root, key, "backlog.md"))).blocks;
    if (open.length) throw new OpError(`task '${key}' has ${open.length} open item(s); close them first`);
    setFm(meta.fields, "status", "done");
    await writeTaskMeta(root, key, meta.fields, meta.body, o.nowDate ?? today());
  }, o);

export const taskArchive = (root: string, key: string, o: LockOpts = {}) =>
  withLock(root, "taskArchive", async () => {
    await assertActiveTask(root, key);
    const open = (await loadBlocks(taskFile(root, key, "backlog.md"))).blocks;
    if (open.length) throw new OpError(`task '${key}' has ${open.length} open item(s); cannot archive`);
    await mkdir(archiveDir(root), { recursive: true });
    await rename(taskDir(root, key), pathJoin(archiveDir(root), key));
  }, o);

export const taskRestore = (root: string, key: string, o: { nowDate?: string } & LockOpts = {}) =>
  withLock(root, "taskRestore", async () => {
    if (!(await exists(pathJoin(archiveDir(root), key)))) throw new OpError(`task '${key}' not in archive`);
    if (await exists(taskDir(root, key))) throw new OpError(`task '${key}' already active`);
    await rename(pathJoin(archiveDir(root), key), taskDir(root, key));
    const meta = await loadTaskMeta(root, key);
    if (meta) { setFm(meta.fields, "status", "active"); await writeTaskMeta(root, key, meta.fields, meta.body, o.nowDate ?? today()); }
  }, o);

export const itemAdd = (root: string, target: { task: string } | { inbox: true }, it: ItemInput, o: { nowDate?: string } & LockOpts = {}) =>
  withLock(root, "itemAdd", () => _itemAdd(root, target, it, o.nowDate ?? today()), o);

export const itemApprove = (root: string, key: string, id: string, o: LockOpts = {}) =>
  withLock(root, "itemApprove", () => _approvePlanAndItem(root, key, id, o.transaction), o);

export const itemSetPlan = (root: string, key: string, id: string, planPath: string, o: LockOpts = {}) =>
  withLock(root, "itemSetPlan", () => _itemSetPlan(root, key, id, planPath), o);

// '-' clears either.
export const itemSetNote = (root: string, key: string, id: string, note: string, o: LockOpts = {}) =>
  withLock(root, "itemSetNote", () => _itemSetNote(root, key, id, note), o);
export const itemSetTitle = (root: string, key: string, id: string, title: string, o: LockOpts = {}) =>
  withLock(root, "itemSetTitle", () => _itemSetTitle(root, key, id, title), o);
export const itemSetPriority = (root: string, key: string, id: string, priority: string, o: LockOpts = {}) =>
  withLock(root, "itemSetPriority", () => _itemSetPriority(root, key, id, priority), o);

const changeOwner = (root: string, key: string, id: string, change: (item: Block) => void, o: LockOpts) =>
  withLock(root, "changeOwner", async () => {
    await assertActiveTask(root, key);
    const path = taskFile(root, key, "backlog.md");
    const f = await loadBlocks(path);
    const item = findItem(f.blocks, id);
    if (!item) throw new OpError(`item '${id}' not in ${key} backlog`);
    change(item);
    await writeBlocks(path, f.title, f.blocks);
  }, o);

export const itemSetOwner = (root: string, key: string, id: string, owner: string, o: LockOpts = {}) =>
  changeOwner(root, key, id, (item) => setOwner(item, owner), o);

// Unlike itemSetOwner, refuses an item another session holds, so sessions can race for it safely.
export const itemClaim = (root: string, key: string, id: string, session: string, o: LockOpts = {}) =>
  changeOwner(root, key, id, (item) => {
    if (session === "-") throw new OpError("claim needs a session name; clear an owner with 'owner'");
    const holder = getField(item, "Owner");
    if (holder && holder !== session) throw new OpError(`item '${id}' belongs to ${holder}`);
    setOwner(item, session);
  }, o);

export const itemSetOrder = (root: string, key: string, id: string, order: string, o: LockOpts = {}) =>
  withLock(root, "itemSetOrder", () => _itemSetOrder(root, key, id, order), o);

export const itemSetDeps = (root: string, key: string, id: string, deps: string[], o: LockOpts = {}) =>
  withLock(root, "itemSetDeps", () => _itemSetDeps(root, key, id, deps), o);

export const itemClose = (root: string, key: string, id: string, opt: { status: "done" | "dropped"; reason?: string; closedDate?: string } & LockOpts) =>
  withLock(root, "itemClose", () => _itemClose(root, key, id, { status: opt.status, reason: opt.reason, closedDate: opt.closedDate ?? today() }), opt);

// Escape hatch, NOT a lifecycle verb: erases the block and frees the id (D1). `force` relaxes
// only the plan guard; the existence and DependsOn guards always apply (D2).
export const itemExpunge = (root: string, key: string, id: string, o: { force?: boolean } & LockOpts = {}) =>
  withLock(root, "itemExpunge", () => _itemExpunge(root, key, id, o.force === true), o);
export const dropItem = (root: string, key: string, id: string, opt: { reason: string } & LockOpts) =>
  withLock(root, "dropItem", () => _itemClose(root, key, id, { status: "dropped", reason: opt.reason, closedDate: today() }), opt);

export const triage = (root: string, id: string, toKey: string, o: LockOpts = {}) =>
  withLock(root, "triage", () => _triage(root, id, toKey), o);

export const reservedIds = (root: string, o: LockOpts = {}) => {
  const canonicalRoot = canonicalOperationRoot(root);
  return withLock(canonicalRoot, "reservedIds", () => reservedIdsImpl(canonicalRoot), o);
};

// The step grammar is also read by claude/mods/pm-band/hooks/plan.ts (stepsOf), which draws the
// steps above the prompt. Change the two together.
const STEP = /^- \[[ x]\] (\d+)\./gm;

// plan-step finds a step by its number, so one without a number could never be checked off.
function assertNumberedSteps(plan: string): void {
  const bad = section(plan, "Implementation Steps").split("\n")
    .filter((line) => /^\s*[-*+] \[[ xX]\]/.test(line) && line.search(STEP) < 0);
  if (bad.length) throw new OpError(`every implementation step must read '- [ ] N. <step>', or plan-step cannot find it; fix the plan and stage it again: ${JSON.stringify(bad[0].trim())}${bad.length > 1 ? ` and ${bad.length - 1} more` : ""}`);
}

function standaloneRefusal(id: string, planPath: string, alternative = ""): OpError {
  return new OpError(`plan ${planPath} is standalone (pm_loop: false), so it cannot be linked to a task; save it with 'pm persist --standalone --id ${id} --plan ${planPath}'${alternative}`);
}

async function reconcileMappedPlanOwner(root: string, id: string, planPath: string, key?: string): Promise<{ outcome: "persisted_selected" | "persisted_parked" }> {
  const canonical = await readStamped(pathJoin(root, planPath));
  const fields = canonical ? parseFrontmatter(canonical.content).fields : [];
  const worktree = getFmField(fields, "worktree");
  const branch = getFmField(fields, "branch");
  if (!worktree || !branch) {
    throw new OpError(`no reservation for '${id}', and ${planPath} is not a saved plan with a worktree; run 'pm worktree ensure' and 'worktree.mjs stage-plan' first`);
  }
  if (getFmField(fields, "id") !== id || getFmField(fields, "status") !== "draft") {
    throw new OpError(`canonical mapped owner is not a retryable draft: ${planPath}`);
  }
  if (key && !inPmLoop(fields)) throw standaloneRefusal(id, planPath);
  if (!key && inPmLoop(fields)) throw new OpError(`canonical plan pm_loop does not match persist mode: ${planPath}`);
  if (key) {
    const backlogPath = taskFile(root, key, "backlog.md");
    const backlog = await loadBlocks(backlogPath);
    const itemIndex = backlog.blocks.findIndex((block) => block.id === id);
    const item = backlog.blocks[itemIndex];
    if (!item || getField(item, "Plan") !== planPath || getField(item, "Status") !== "draft") {
      throw new OpError(`canonical mapped owner has no exact draft backlog item: ${key}/${id}`);
    }
    await assertNoOtherOwners(root, backlogPath, itemIndex, id, planPath);
  }
  const targetRoot = pathJoin(root, worktree);
  const targetEntry = listGitWorktrees(root).find((entry: { path: string; branch: string }) => pathJoin(entry.path) === pathJoin(targetRoot));
  if (!targetEntry || targetEntry.branch !== branch) throw new OpError(`mapped worktree/branch is unavailable: ${worktree} (${branch})`);
  const targetObserved = await readState(targetRoot, "current.txt");
  if (targetObserved && targetObserved !== planPath) throw new OpError(`target current conflict: ${targetObserved}`);
  const targetResult = await writeCurrentCAS(targetRoot, targetObserved, planPath);
  if (!targetResult.updated && targetResult.current !== planPath) {
    throw new OpError(`target pointer reconciliation failed: ${targetResult.current}`);
  }
  const mainCurrent = await readState(root, "current.txt");
  return { outcome: mainCurrent === planPath ? "persisted_selected" : "persisted_parked" };
}

// design persist transaction: create+link the item AND point current.txt together.
async function _createPlanAndBacklogItem(
  root: string,
  key: string,
  it: ItemInput,
  planPath: string,
  reservationPaths: { json: string; stage: string },
  transaction: TransactionOptions = {},
): Promise<{ outcome: "persisted_selected" | "persisted_parked" }> {
    await assertActiveTask(root, key);
    const backlogPath = taskFile(root, key, "backlog.md");
    const backlog = await loadBlocks(backlogPath);
    const existingIndex = backlog.blocks.findIndex((block) => block.id === it.id);
    const existing = backlog.blocks[existingIndex];
    let linkExisting = false;
    if (existing) {
      const existingPlan = getField(existing, "Plan");
      const existingStatus = getField(existing, "Status");
      const exactRetry = existingPlan === planPath && existingStatus === "draft";
      linkExisting = existingPlan === "-" && existingStatus === "open";
      if (!exactRetry && !linkExisting) {
        if (existingPlan !== planPath) throw new OpError(`id '${it.id}' already used by another plan`);
        throw new OpError(`existing item '${it.id}' is not a retryable draft (status: ${existingStatus ?? "missing"})`);
      }
      await assertNoOtherOwners(root, backlogPath, existingIndex, it.id, planPath);
    } else {
      if ((await reservedIdsImpl(root)).has(it.id)) throw new OpError(`id '${it.id}' already used (reserved, no reuse)`);
      if (await planInUse(root, planPath)) throw new OpError(`plan '${planPath}' already linked (1:1)`);
    }

    const targets: TransactionTarget[] = [];
    const reservationStamped = await readStamped(reservationPaths.json);
    const stageStamped = await readStamped(reservationPaths.stage);
    if (!reservationStamped) throw new OpError(`reservation '${it.id}' is missing its JSON`);
    const reservation = JSON.parse(reservationStamped.content);
    const canonical = await readStamped(pathJoin(root, planPath));
    const ownerContent = stageStamped?.content ?? canonical?.content;
    if (!ownerContent) throw new OpError(`reservation '${it.id}' has neither a staged nor canonical plan`);
    const ownerHash = createHash("sha256").update(ownerContent).digest("hex");
    if (reservation.id !== it.id || reservation.stage_sha256 !== ownerHash) throw new OpError(`reservation '${it.id}' owner hash mismatch`);
    const stagedFm = parseFrontmatter(ownerContent).fields;
    for (const [field, expected] of [["id", it.id], ["status", "draft"], ["branch", reservation.branch], ["worktree", reservation.worktree], ["base_commit", reservation.base_commit]] as [string, string][]) {
      if (getFmField(stagedFm, field) !== expected) throw new OpError(`staged plan ${field} does not match reservation`);
    }
    if (!inPmLoop(stagedFm)) throw standaloneRefusal(it.id, planPath, ", or set 'pm_loop: true' in the plan and stage it again");
    if (stageStamped && canonical && canonical.content !== stageStamped.content) throw new OpError(`canonical plan conflict: ${planPath}`);
    if (!canonical) {
      assertNumberedSteps(ownerContent);
      targets.push(await makeTarget(root, pathJoin(root, planPath), regularDescriptor(ownerContent)));
    }
    const targetRoot = pathJoin(root, reservation.worktree);
    const targetObserved = await readState(targetRoot, "current.txt");
    if (targetObserved && targetObserved !== planPath) throw new OpError(`target current conflict: ${targetObserved}`);

    if (!existing) {
      backlog.blocks.push(backlogBlock({ ...it, plan: planPath }, "draft"));
      targets.push(await makeTarget(root, backlogPath, regularDescriptor(serializeBlocks(backlog.title || `${key} — Backlog`, backlog.blocks))));
    } else if (linkExisting) {
      setField(existing, "Plan", planPath);
      setField(existing, "Status", "draft");
      targets.push(await makeTarget(root, backlogPath, regularDescriptor(serializeBlocks(backlog.title || `${key} — Backlog`, backlog.blocks))));
    }
    const reopened = await reopenedTaskMeta(root, key, today());
    if (reopened !== null) targets.push(await makeTarget(root, taskFile(root, key, "task.md"), regularDescriptor(reopened)));
    if (targets.length) await runTransaction(root, "persist-plan", targets, transaction);

    const targetSeed = await writeCurrentCAS(targetRoot, targetObserved, planPath);
    if (!targetSeed.updated && targetSeed.current !== planPath) throw new OpError(`target pointer reconciliation failed: ${targetSeed.current}`);
    const mainResult = await writeCurrentCAS(root, reservation.expected_main_current ?? "", planPath);
    const outcome = mainResult.updated || mainResult.current === planPath ? "persisted_selected" : "persisted_parked";
    await unlink(reservationPaths.stage).catch(() => {});
    await unlink(reservationPaths.json).catch(() => {});
    return { outcome };
}

export const createPlanAndBacklogItem = async (root: string, key: string, it: ItemInput, planPath: string, o: LockOpts = {}) => {
  const main = mainCheckout(root);
  // A successful persist removes its reservation, so a retry has only the saved plan to go by.
  if (!(await readReservation(main, it.id))) {
    return withLock(main, "createPlanAndBacklogItem", () => reconcileMappedPlanOwner(main, it.id, planPath, key), o);
  }
  return withReservationLock(main, it.id, ({ json, stage }: { json: string; stage: string }) =>
    withLock(main, "createPlanAndBacklogItem", () => _createPlanAndBacklogItem(main, key, it, planPath, { json, stage }, o.transaction), o));
};

export const createStandalonePlan = async (root: string, id: string, planPath: string, o: LockOpts = {}) => {
  const main = mainCheckout(root);
  const reservation = await readReservation(main, id);
  if (!reservation) return withLock(main, "createStandalonePlan", () => reconcileMappedPlanOwner(main, id, planPath), o);
  return withReservationLock(main, id, ({ json, stage }: { json: string; stage: string }) =>
    withLock(main, "createStandalonePlan", async () => {
      const reservationStamped = await readStamped(json);
      const stageStamped = await readStamped(stage);
      if (!reservationStamped) throw new OpError(`reservation '${id}' is missing its JSON`);
      const data = JSON.parse(reservationStamped.content);
      const canonical = await readStamped(pathJoin(main, planPath));
      const ownerContent = stageStamped?.content ?? canonical?.content;
      if (!ownerContent) throw new OpError(`reservation '${id}' has neither a staged nor canonical plan`);
      const ownerHash = createHash("sha256").update(ownerContent).digest("hex");
      const fm = parseFrontmatter(ownerContent).fields;
      if (data.stage_sha256 !== ownerHash || getFmField(fm, "id") !== id || inPmLoop(fm)) {
        throw new OpError(`standalone plan owner does not match reservation '${id}'`);
      }
      if (stageStamped && canonical && canonical.content !== stageStamped.content) throw new OpError(`canonical plan conflict: ${planPath}`);
      if (!canonical) assertNumberedSteps(ownerContent);
      const targetRoot = pathJoin(main, data.worktree);
      const targetObserved = await readState(targetRoot, "current.txt");
      if (targetObserved && targetObserved !== planPath) throw new OpError(`target current conflict: ${targetObserved}`);
      if (!canonical) await runTransaction(main, "persist-standalone", [
        await makeTarget(main, pathJoin(main, planPath), regularDescriptor(ownerContent)),
      ]);
      const targetResult = await writeCurrentCAS(targetRoot, targetObserved, planPath);
      if (!targetResult.updated && targetResult.current !== planPath) {
        throw new OpError(`target pointer reconciliation failed: ${targetResult.current}`);
      }
      const mainResult = await writeCurrentCAS(main, data.expected_main_current ?? "", planPath);
      const outcome = mainResult.updated || mainResult.current === planPath ? "persisted_selected" : "persisted_parked";
      await unlink(stage).catch(() => {});
      await unlink(json).catch(() => {});
      return { outcome };
    }, o));
};

// retro close transaction: plan→terminal + item backlog→closed + harvest + clear pointers, all-or-nothing.
export const completePlanFromRetro = (
  root: string,
  key: string,
  id: string,
  opt: { planPath: string; terminalStatus: "done" | "dropped"; reason?: string; deferred?: Deferred[]; closedDate?: string } & LockOpts,
) => {
  const canonicalRoot = canonicalOperationRoot(root);
  return withLock(canonicalRoot, "completePlanFromRetro", async () => {
  const deferred = opt.deferred ?? [];
  // preconditions — EVERY check BEFORE any write, so the transaction is all-or-nothing.
  if (opt.terminalStatus !== "done" && opt.terminalStatus !== "dropped") throw new OpError(`complete status must be 'done' or 'dropped' (got '${opt.terminalStatus}')`);
  if (opt.terminalStatus === "dropped" && !opt.reason) throw new OpError("drop requires a Reason");
  await _harvestPreflight(canonicalRoot, deferred);
  const item = findItem((await loadBlocks(taskFile(canonicalRoot, key, "backlog.md"))).blocks, id);
  if (!item) throw new OpError(`item '${id}' not in ${key} backlog`);
  const itemPlan = getField(item, "Plan") ?? "-";
  if (itemPlan !== opt.planPath) throw new OpError(`item '${id}' is linked to plan '${itemPlan}', not '${opt.planPath}' — refusing to complete the wrong plan`);
  if (!(await exists(pathJoin(canonicalRoot, opt.planPath)))) throw new OpError(`plan not found: ${opt.planPath}`);
  const planPath = pathJoin(canonicalRoot, opt.planPath);
  const planStamped = await readStamped(planPath);
  if (!planStamped) throw new OpError(`plan not found: ${opt.planPath}`);
  const backlogPath = taskFile(canonicalRoot, key, "backlog.md");
  const closedPath = taskFile(canonicalRoot, key, "closed.md");
  const backlog = await loadBlocks(backlogPath);
  const index = backlog.blocks.findIndex((block) => block.id === id);
  if (index < 0) throw new OpError(`item '${id}' not in ${key} backlog`);
  const [closing] = backlog.blocks.splice(index, 1);
  for (const d of deferred) backlog.blocks.push(backlogBlock({ ...d }, "open"));
  const closed = await loadBlocks(closedPath);
  const closedBlock: Block = { id, title: closing.title, fields: [] };
  setField(closedBlock, "Status", opt.terminalStatus);
  setField(closedBlock, "Plan", opt.planPath);
  if (opt.reason) setField(closedBlock, "Reason", opt.reason);
  setField(closedBlock, "Closed", opt.closedDate ?? today());
  setField(closedBlock, "ClosedSource", "op");
  closed.blocks.unshift(closedBlock);
  const checkouts = completionCheckouts(canonicalRoot);
  await withCurrentLocks(checkouts, async () => {
    const pointerTargets = await completionCurrentTargets(canonicalRoot, checkouts, opt.planPath);
    await runTransaction(canonicalRoot, "complete-plan", [
      await makeTarget(canonicalRoot, planPath, regularDescriptor(planContentWithStatus(planStamped.content, opt.terminalStatus))),
      await makeTarget(canonicalRoot, backlogPath, regularDescriptor(serializeBlocks(backlog.title, backlog.blocks))),
      await makeTarget(canonicalRoot, closedPath, regularDescriptor(serializeBlocks(closed.title, closed.blocks))),
      ...pointerTargets,
    ], opt.transaction);
  });
  }, opt);
};

export const reclassifyClosedPlan = (
  root: string,
  key: string,
  id: string,
  opt: { planPath: string; terminalStatus: "done" | "dropped"; reason?: string } & LockOpts,
) => withLock(root, "reclassifyClosedPlan", async () => {
  const target = opt.terminalStatus;
  const reason = opt.reason?.trim();
  if (target !== "done" && target !== "dropped") {
    throw new OpError(`reclassify status must be 'done' or 'dropped' (got '${target}')`);
  }
  if (target === "done" && opt.reason !== undefined) throw new OpError("done reclassification does not accept a Reason");
  if (target === "dropped" && !reason) throw new OpError("dropped reclassification requires a non-empty Reason");

  await assertActiveTask(root, key);
  const backlog = await loadBlocks(taskFile(root, key, "backlog.md"));
  if (findItem(backlog.blocks, id)) throw new OpError(`item '${id}' is still in ${key} backlog; only closed items can be reclassified`);

  const closedPath = taskFile(root, key, "closed.md");
  const closed = await loadBlocks(closedPath);
  const item = findItem(closed.blocks, id);
  if (!item) throw new OpError(`item '${id}' not in ${key} closed items`);
  const itemPlan = getField(item, "Plan") ?? "-";
  if (itemPlan !== opt.planPath) {
    throw new OpError(`item '${id}' is linked to plan '${itemPlan}', not '${opt.planPath}' — refusing to reclassify the wrong plan`);
  }

  const planPath = pathJoin(root, opt.planPath);
  const planStamped = await readStamped(planPath);
  if (!planStamped) throw new OpError(`plan not found: ${opt.planPath}`);
  const planFields = parseFrontmatter(planStamped.content).fields;
  if (getFmField(planFields, "id") !== id) throw new OpError(`plan id does not match closed item '${id}'`);
  if (!inPmLoop(planFields)) throw new OpError(`plan ${opt.planPath} is standalone (pm_loop: false)`);

  const planFrom = getFmField(planFields, "status") ?? "";
  const itemFrom = getField(item, "Status") ?? "";
  if (planFrom !== "done" && planFrom !== "dropped") throw new OpError(`plan status '${planFrom}' is not terminal`);
  if (itemFrom !== "done" && itemFrom !== "dropped") throw new OpError(`closed item status '${itemFrom}' is not terminal`);

  const currentReason = getField(item, "Reason");
  const desiredReason = target === "dropped" ? reason! : null;
  const unchanged = planFrom === target && itemFrom === target && currentReason === desiredReason;
  const result = { outcome: unchanged ? "unchanged" as const : "changed" as const, planFrom, itemFrom, status: target };
  if (unchanged) return result;

  setField(item, "Status", target);
  item.fields = item.fields.filter(([field]) => field.toLowerCase() !== "reason");
  if (desiredReason !== null) setField(item, "Reason", desiredReason);
  await runTransaction(root, "reclassify-closed-plan", [
    await makeTarget(root, planPath, regularDescriptor(planContentWithStatus(planStamped.content, target))),
    await makeTarget(root, closedPath, regularDescriptor(serializeBlocks(closed.title, closed.blocks))),
  ], opt.transaction);
  return result;
}, opt);

export const standaloneApprove = (root: string, planPath: string, o: LockOpts = {}) => {
  const canonicalRoot = canonicalOperationRoot(root);
  return withLock(canonicalRoot, "standaloneApprove", () => _setStandalonePlanStatus(canonicalRoot, planPath, "active", o.transaction), o);
};

export const standaloneComplete = (root: string, planPath: string, status: "done" | "dropped", o: LockOpts = {}) => {
  const canonicalRoot = canonicalOperationRoot(root);
  return withLock(canonicalRoot, "standaloneComplete", async () => {
    const checkouts = completionCheckouts(canonicalRoot);
    await withCurrentLocks(checkouts, async () => {
      const pointerTargets = await completionCurrentTargets(canonicalRoot, checkouts, planPath);
      await _setStandalonePlanStatus(canonicalRoot, planPath, status, o.transaction, pointerTargets);
    });
  }, o);
};

export const planStep = (root: string, planPath: string, step: number, checked: boolean, o: LockOpts = {}) =>
  withLock(root, "planStep", async () => {
    if (!Number.isInteger(step) || step < 1) throw new OpError("plan step must be a positive integer");
    const path = pathJoin(root, planPath);
    const stamped = await readStamped(path);
    if (!stamped) throw new OpError(`plan not found: ${planPath}`);
    let seen = 0;
    let found = false;
    const next = stamped.content.replace(STEP, (line, number) => {
      seen++;
      if (Number(number) !== step) return line;
      found = true;
      return line.replace(/^- \[[ x]\]/, checked ? "- [x]" : "- [ ]");
    });
    if (!found) throw new OpError(`plan step ${step} not found (${seen} numbered steps scanned)`);
    await runTransaction(root, checked ? "plan-step-check" : "plan-step-uncheck", [
      await makeTarget(root, path, regularDescriptor(next)),
    ]);
  }, o);

// retro memory write: upsert a single durable-decision note by title (lock-held).
// Block shape: id = title, no inline title, Note + Date.
async function _addTaskMemory(root: string, key: string, m: MemoryInput, nowDate: string): Promise<void> {
  const title = m.title.trim();
  if (!title || /[*\n\r]/.test(title)) throw new OpError("memory note title must be non-empty and free of '*' or newlines (it becomes the block id)");
  await assertActiveTask(root, key); // done tasks allowed; archived refused
  const f = await loadBlocks(taskFile(root, key, "memory.md"));
  let b = findItem(f.blocks, title);
  if (!b) { b = { id: title, title: "", fields: [] }; f.blocks.push(b); }
  setField(b, "Note", m.note ?? "");
  setField(b, "Date", m.date ?? nowDate);
  await writeBlocks(taskFile(root, key, "memory.md"), f.title || `${key} — Memory`, f.blocks);
}

// retro's single-note memory writer (the CLI `memory <KEY> add` surface).
export const addTaskMemory = (root: string, key: string, m: MemoryInput, o: { nowDate?: string } & LockOpts = {}) =>
  withLock(root, "addTaskMemory", () => _addTaskMemory(root, key, m, o.nowDate ?? today()), o);
