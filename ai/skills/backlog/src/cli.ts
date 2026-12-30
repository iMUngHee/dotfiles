// CLI entry for backlog and design — the single deterministic write path (no
// hand-edited markdown). Read subcmds (list/tree/get/next/recent/validate) +
// write subcmds routed to ops.ts. root = $PM_ROOT or `git rev-parse --show-toplevel`.
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { nextCandidates, resolveItem, buildNextPrompt, recentClosed, listActiveTasks, section, type Candidate } from "./join.ts";
import { parseBlocks, parseFrontmatter, getField, getFmField, taskFile, readStamped } from "./store.ts";
import { join } from "node:path";
import {
  assertSupportedStore,
  bindSession,
  ensureManagedWorktree,
  planCommandRoot,
  pruneManagedWorktree,
  resolveCurrent,
  readReservation,
  validateManagedWorktrees,
} from "../../../lib/worktree.mjs";

// `pos` is deliberately typed possibly-undefined: an argument typed as a flag (`--id x` instead
// of a bare `x`) leaves its positional slot empty, and the old `string[]` type let that
// `undefined` flow into ops as if it were a real id. Every positional read goes through req(),
// which only throws — it never substitutes a default, so success paths are unchanged and the
// compiler enumerates any site that forgets.
function req(v: string | undefined, name: string): string {
  if (v === undefined) throw new Error(`missing <${name}>`);
  return v;
}

// These take no value, so the argument after one is a positional.
const SWITCHES = new Set(["all", "dry-run", "force", "inbox", "json", "standalone"]);

interface Parsed { pos: (string | undefined)[]; opts: Record<string, string | true>; }
function parseArgs(rest: string[]): Parsed {
  const pos: (string | undefined)[] = [], opts: Record<string, string | true> = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--") || (a.startsWith("-") && a.length === 2 && !/^-\d/.test(a))) {
      const key = a.replace(/^-+/, "");
      const next = rest[i + 1];
      if (SWITCHES.has(key) || next === undefined || next.startsWith("--")) opts[key] = true;
      else { opts[key] = next; i++; }
    } else pos.push(a);
  }
  return { pos, opts };
}

async function findTask(root: string, id: string): Promise<string | null> {
  for (const key of await listActiveTasks(root)) {
    for (const f of ["backlog.md", "closed.md"]) {
      const s = await readStamped(taskFile(root, key, f));
      if (s && parseBlocks(s.content).blocks.some((b) => b.id === id)) return key;
    }
  }
  return null;
}

// A plan without a worktree has no root of its own, and ops reports a plan that does not exist.
async function planRoot(root: string, plan: string): Promise<string> {
  const stamped = await readStamped(join(root, plan));
  const mapped = stamped && getFmField(parseFrontmatter(stamped.content).fields, "worktree");
  return mapped ? planCommandRoot({ root, plan }) : root;
}

async function persistRoot(root: string, id: string, plan: string): Promise<string> {
  return (await readReservation(root, id)) ? planCommandRoot({ root, id }) : planRoot(root, plan);
}

function itemLabel(c: Candidate): string {
  return `  [${c.priority}] ${c.key}/${c.id}${c.owner ? " @" + c.owner : ""}`;
}

function fmtCandidates(cs: Candidate[]): string {
  if (!cs.length) return "  (none)";
  return cs.map((c) => `${itemLabel(c)} — ${c.title}${c.plan ? " *" : ""}`).join("\n");
}
export const SESSION_BINDING_PARTIAL_EXIT = 2;
export const SESSION_BINDING_FAILURES = [
  "invalid_tool",
  "missing_session_id",
  "missing_plan",
  "terminal",
  "invalid_plan_status",
  "invalid_mapping",
  "missing_worktree",
  "branch_mismatch",
  "binding_store_unsafe",
  "binding_store_error",
] as const;
const SESSION_BINDING_FAILURE_SET = new Set<string>(SESSION_BINDING_FAILURES);

async function bindLifecyclePlan(root: string, plan: string, operation: "persist" | "select"): Promise<{ line: string; code: number }> {
  const tool = process.env.PM_SESSION_TOOL;
  const sessionId = process.env.PM_SESSION_ID;
  if (!tool && !sessionId) return { line: "session_binding: not_requested", code: 0 };
  const result = await bindSession({ root, tool, sessionId, plan });
  if (result.status === "ok" && result.binding_status === "bound") {
    return { line: "session_binding: bound", code: 0 };
  }
  // Without a usable session identity the status is a plain `unbound`, and `reason` holds the cause.
  const cause = result.status === "unbound" ? result.reason : result.status;
  const reason = SESSION_BINDING_FAILURE_SET.has(cause) ? cause : "binding_internal_error";
  return {
    line: `session_binding: unbound (${reason}); do not retry ${operation}`,
    code: SESSION_BINDING_PARTIAL_EXIT,
  };
}

async function lifecycleResult(out: string, root: string, plan: string, operation: "persist" | "select") {
  const binding = await bindLifecyclePlan(root, plan, operation);
  return { out: `${out}\n${binding.line}`, code: binding.code };
}

export async function runCli(root: string, argv: string[]): Promise<{ out: string; code: number }> {
  const [cmd, ...rest] = argv;
  const { pos, opts } = parseArgs(rest);
  const str = (v: string | true | undefined): string | undefined => (typeof v === "string" ? v : undefined);

  if (cmd) await assertSupportedStore(root);

  switch (cmd) {
    case "list": {
      const nc = await nextCandidates(root);
      if (opts.task !== undefined) {
        const key = req(str(opts.task), "KEY");
        // An empty list would read as finished work when the key or the repository is wrong.
        if (!(await listActiveTasks(root)).includes(key)) throw new Error(`no task '${key}' in ${root}`);
        nc.eligible = nc.eligible.filter((c) => c.key === key);
        nc.blocked = nc.blocked.filter((c) => c.key === key);
      }
      // --json: the same partition as the text below, for machine readers. The backlog tab and
      // graph of claude/mods/pm-band run `list --json --all`; `--all` changes nothing here.
      if (opts.json) return { out: JSON.stringify(nc, null, 2), code: 0 };
      const blk = nc.blocked;
      const out = ["## Eligible (next candidates)", fmtCandidates(nc.eligible),
        blk.length ? "\n## Blocked (dependency or earlier-Order sibling)" : "",
        // Name the cause: an Order chain and a DependsOn otherwise look identical here, which is
        // why clearing deps while a chain remains reads as having done nothing.
        blk.length ? blk.map((c) => `${itemLabel(c)} — blocked by ${c.blockedBy}${c.blockedByReason === "order" ? " (earlier Order — clear it with `reorder " + c.key + " " + c.id + " -`)" : " (dependency)"}`).join("\n") : "",
        nc.inbox ? `\n> inbox: ${nc.inbox} awaiting triage` : ""].filter(Boolean).join("\n");
      return { out, code: 0 };
    }
    case "tree": {
      const lines: string[] = [];
      for (const key of await listActiveTasks(root)) {
        const s = await readStamped(taskFile(root, key, "backlog.md"));
        const bl = s ? parseBlocks(s.content).blocks : [];
        lines.push(`${key} (${bl.length} open)`);
        for (const b of bl) lines.push(`  - ${b.id} [${getField(b, "Status")}] ${b.title}`);
      }
      return { out: lines.join("\n") || "(no tasks)", code: 0 };
    }
    case "get": {
      const id = req(pos[0], "id");
      const key = str(opts.task) ?? (await findTask(root, id));
      if (!key) return { out: `item '${id}' not found`, code: 1 };
      const v = await resolveItem(root, key, id);
      return v ? { out: JSON.stringify(v, null, 2), code: 0 } : { out: `item '${id}' not found in ${key}`, code: 1 };
    }
    case "next": {
      const nc = await nextCandidates(root);
      const id = pos[0];
      if (!id) return { out: "## Choose a candidate (nothing is selected automatically):\n" + fmtCandidates(nc.eligible), code: 0 };
      const key = str(opts.task) ?? (await findTask(root, id));
      if (!key) return { out: `item '${id}' not found`, code: 1 };
      const v = await resolveItem(root, key, id);
      if (!v) return { out: `item '${id}' not found in ${key}`, code: 1 };
      return { out: buildNextPrompt(v, nc.inbox), code: 0 };
    }
    case "recent": {
      const rows = await recentClosed(root, Number(str(opts.limit) ?? 20));
      return { out: rows.map((r) => `${r.closed}  [${r.status}] ${r.key}/${r.id} — ${r.title}${r.plan ? "" : ` (${r.reason})`}`).join("\n") || "(none)", code: 0 };
    }
    case "archive-plans": {
      const { archivePlans, formatArchive } = await import("./archive.ts");
      return { out: formatArchive(await archivePlans(root, { today: str(opts.today), dryRun: Boolean(opts["dry-run"]) })), code: 0 };
    }
    case "validate": {
      const { validateRoadmap, formatReport } = await import("./validate.ts");
      const r = await validateRoadmap(root);
      return { out: formatReport(r), code: r.errors.length ? 1 : 0 };
    }
  }

  // Read-only views, including the /pm panel, need no transaction engine.
  const ops = await import("./ops.ts");
  switch (cmd) {
    case "task": {
      const sub = req(pos[0], "create|done|archive|restore"), key = req(pos[1], "KEY");
      if (sub === "create") await ops.taskCreate(root, key, str(opts.title) ?? key);
      else if (sub === "done") await ops.taskDone(root, key);
      else if (sub === "archive") await ops.taskArchive(root, key);
      else if (sub === "restore") await ops.taskRestore(root, key);
      else return { out: `unknown task subcmd '${sub}'`, code: 1 };
      return { out: `task ${key}: ${sub} ok`, code: 0 };
    }
    case "add": {
      const id = req(pos[0], "id"), title = str(opts.title) ?? (pos.slice(1).join(" ") || id);
      const target = opts.inbox ? { inbox: true as const } : { task: str(opts.task)! };
      if (!opts.inbox && !str(opts.task)) return { out: "add needs --task <KEY> or --inbox", code: 1 };
      if (opts.owner === true) throw new Error("missing <owner>");
      await ops.itemAdd(root, target, { id, title, owner: opts.owner, priority: str(opts.p), order: str(opts.o), note: str(opts.note) });
      return { out: `added ${id}`, code: 0 };
    }
    case "owner": {
      const key = req(pos[0], "KEY"), id = req(pos[1], "id"), owner = req(pos[2], "owner");
      if (pos.length !== 3) throw new Error("owner needs <KEY> <id> <session|->");
      await ops.itemSetOwner(root, key, id, owner);
      return { out: owner === "-" ? `cleared owner on ${key}/${id}` : `assigned ${key}/${id} to ${owner}`, code: 0 };
    }
    case "claim": {
      const key = req(pos[0], "KEY"), id = req(pos[1], "id"), session = req(pos[2], "session");
      if (pos.length !== 3) throw new Error("claim needs <KEY> <id> <session>");
      await ops.itemClaim(root, key, id, session);
      return { out: `${session} holds ${key}/${id}`, code: 0 };
    }
    case "plan": { const [k, i, v] = [req(pos[0], "KEY"), req(pos[1], "id"), req(pos[2], "plan-path")]; await ops.itemSetPlan(root, k, i, v); return { out: `linked ${i} → ${v}`, code: 0 }; }
    // '-' clears a note or a title.
    case "note": {
      const [k, i] = [req(pos[0], "KEY"), req(pos[1], "id")];
      const text = pos.slice(2).join(" ");
      if (!text) return { out: "note needs <KEY> <id> <text|-> (use - to clear)", code: 1 };
      await ops.itemSetNote(root, k, i, text);
      return { out: text === "-" ? `cleared note on ${k}/${i}` : `noted ${k}/${i}`, code: 0 };
    }
    case "retitle": {
      const [k, i] = [req(pos[0], "KEY"), req(pos[1], "id")];
      const text = pos.slice(2).join(" ");
      if (!text) return { out: "retitle needs <KEY> <id> <title|-> (use - to clear)", code: 1 };
      await ops.itemSetTitle(root, k, i, text);
      return { out: text === "-" ? `cleared title on ${k}/${i}` : `retitled ${k}/${i} → ${text}`, code: 0 };
    }
    case "reprioritize": { const [k, i, v] = [req(pos[0], "KEY"), req(pos[1], "id"), req(pos[2], "P0|P1|P2|P3")]; await ops.itemSetPriority(root, k, i, v); return { out: `reprioritized ${i} → ${v}`, code: 0 }; }
    case "reorder": { const [k, i, v] = [req(pos[0], "KEY"), req(pos[1], "id"), req(pos[2], "order|-")]; await ops.itemSetOrder(root, k, i, v); return { out: v === "-" ? `cleared order on ${k}/${i}` : `reordered ${i} → ${v}`, code: 0 }; }
    // dependency edges: `depend <KEY> <id> <csv|->` sets the full DependsOn list; `-` clears.
    case "depend": {
      const [key, id, targets] = pos;
      if (!key || !id || targets === undefined) return { out: "depend needs <KEY> <id> <csv|->", code: 1 };
      const deps = targets === "-" ? [] : targets.split(",").map((s) => s.trim()).filter(Boolean);
      await ops.itemSetDeps(root, key, id, deps);
      return { out: deps.length ? `depend ${key}/${id} → ${deps.join(", ")}` : `cleared deps on ${key}/${id}`, code: 0 };
    }
    case "approve": {
      if (opts.standalone) {
        const plan = str(opts.plan) ?? pos[0];
        if (!plan) return { out: "approve --standalone needs --plan <path>", code: 1 };
        await ops.standaloneApprove(await planRoot(root, plan), plan);
        return { out: `approved standalone ${plan}`, code: 0 };
      }
      const [aKey, aId] = [req(pos[0], "KEY"), req(pos[1], "id")];
      const plan = (await resolveItem(root, aKey, aId))?.plan;
      await ops.itemApprove(plan ? await planRoot(root, plan.path) : root, aKey, aId);
      return { out: `approved ${pos[1]}`, code: 0 };
    }
    case "close": {
      const status = str(opts.status) ?? "done";
      if (status !== "done" && status !== "dropped") return { out: `close --status must be done|dropped (got '${status}')`, code: 1 };
      if (opts.plan !== undefined) return { out: "close takes no --plan: it ends an item that has none. `complete <KEY> <id> --plan <path>` ends an item and its plan", code: 1 };
      const [cKey, cId] = [req(pos[0], "KEY"), req(pos[1], "id")];
      await ops.itemClose(root, cKey, cId, { status, reason: str(opts.reason) });
      return { out: `closed ${pos[1]}`, code: 0 };
    }
    case "drop": { const [k, i] = [req(pos[0], "KEY"), req(pos[1], "id")]; await ops.dropItem(root, k, i, { reason: str(opts.reason) ?? "" }); return { out: `dropped ${i}`, code: 0 }; }
    // Escape hatch, not a lifecycle verb: erases the block and frees the id. See SKILL.md.
    case "expunge": {
      const [key, id] = pos;
      if (!key || !id) return { out: "expunge needs <KEY> <id> (use _INBOX for an untriaged item)", code: 1 };
      await ops.itemExpunge(root, key, id, { force: opts.force === true });
      return { out: `expunged ${key}/${id} — id released`, code: 0 };
    }
    case "triage": { const [i, k] = [req(pos[0], "id"), req(pos[1], "KEY")]; await ops.triage(root, i, k); return { out: `triaged ${i} → ${k}`, code: 0 }; }
    // design persist hook: create+link the item AND point current.txt, one transaction.
    case "persist": {
      const plan = str(opts.plan) ?? pos[2];
      if (!plan) return { out: "persist needs a plan path (--plan or 3rd arg)", code: 1 };
      if (opts.standalone) {
        const id = str(opts.id) ?? pos[0];
        if (!id) return { out: "persist --standalone needs --id <id>", code: 1 };
        const at = await persistRoot(root, id, plan);
        const persisted = await ops.createStandalonePlan(at, id, plan);
        return lifecycleResult(`${persisted.outcome} standalone ${id} → ${plan}`, at, plan, "persist");
      }
      const [key, id] = [req(pos[0], "KEY"), req(pos[1], "id")];
      const at = await persistRoot(root, id, plan);
      const persisted = await ops.createPlanAndBacklogItem(at, key, { id, title: str(opts.title) ?? id }, plan);
      return lifecycleResult(`${persisted.outcome} ${id} → ${plan}`, at, plan, "persist");
    }
    // retro close hook: plan→terminal + item→closed + structured ## Deferred harvest, atomic.
    case "complete": {
      const plan = str(opts.plan);
      if (!plan) return { out: "complete needs --plan <path>", code: 1 };
      const status = str(opts.status) ?? "done";
      if (status !== "done" && status !== "dropped") return { out: `complete --status must be done|dropped (got '${status}')`, code: 1 };
      const at = await planRoot(root, plan);
      if (opts.standalone) {
        await ops.standaloneComplete(at, plan, status);
        return { out: `completed standalone ${plan} (${status})`, code: 0 };
      }
      const [key, id] = [req(pos[0], "KEY"), req(pos[1], "id")];
      const s = await readStamped(join(at, plan));
      const deferred = s
        ? parseBlocks(section(s.content, "Deferred")).blocks.map((b) => ({
            id: b.id, title: b.title,
            priority: getField(b, "Priority") ?? undefined,
            order: getField(b, "Order") ?? undefined, // raw string preserved; ops assertOrder validates (no lossy Number())
            note: getField(b, "Note") ?? undefined,
          }))
        : [];
      await ops.completePlanFromRetro(at, key, id, {
        planPath: plan, terminalStatus: status,
        reason: str(opts.reason), deferred,
      });
      return { out: `completed ${id} (${status})${deferred.length ? `, harvested ${deferred.length} deferred` : ""}`, code: 0 };
    }
    case "reclassify": {
      const [key, id] = pos;
      const plan = str(opts.plan);
      if (!key || !id || !plan) return { out: "reclassify needs <KEY> <id> --plan <path> --status done|dropped [--reason <text>]", code: 1 };
      const status = str(opts.status);
      if (status !== "done" && status !== "dropped") return { out: `reclassify --status must be done|dropped (got '${status ?? ""}')`, code: 1 };
      const reason = str(opts.reason);
      if (status === "done" && opts.reason !== undefined) return { out: "reclassify --status done does not accept --reason", code: 1 };
      if (status === "dropped" && !reason?.trim()) return { out: "reclassify --status dropped requires a non-empty --reason", code: 1 };
      const result = await ops.reclassifyClosedPlan(root, key, id, {
        planPath: plan, terminalStatus: status, reason,
      });
      if (result.outcome === "unchanged") return { out: `unchanged ${id} (${status})`, code: 0 };
      return { out: `reclassified ${id} (plan ${result.planFrom}→${status}, item ${result.itemFrom}→${status})`, code: 0 };
    }
    case "plan-step": {
      const [action, plan, rawStep] = [pos[0], req(pos[1], "plan"), req(pos[2], "step")];
      if (action !== "check" && action !== "uncheck") return { out: "plan-step needs check|uncheck <plan> <step>", code: 1 };
      await ops.planStep(await planRoot(root, plan), plan, Number(rawStep), action === "check");
      return { out: `plan-step ${action} ${plan} ${rawStep}`, code: 0 };
    }
    case "select": {
      const plan = str(opts.plan) ?? pos[0];
      if (!plan) return { out: "select needs --plan <path>", code: 1 };
      const result = await ops.selectPlan(root, plan);
      if (!result.selected) return { out: result.reason, code: 1 };
      return lifecycleResult(`selected ${plan}`, root, plan, "select");
    }
    case "worktree": {
      const [sub] = pos;
      let result: unknown;
      if (sub === "resolve") result = await resolveCurrent(root);
      else if (sub === "ensure") result = await ensureManagedWorktree({ root, id: str(opts.id), base: str(opts.base), baseCommit: str(opts["base-commit"]), start: str(opts.start), branch: str(opts.branch), worktree: str(opts.path) });
      else if (sub === "validate") result = await validateManagedWorktrees(root, { all: Boolean(opts.all) });
      else if (sub === "prune") result = await pruneManagedWorktree({ root, plan: str(opts.plan) });
      else return { out: "worktree needs resolve|ensure|validate|prune", code: 1 };
      return { out: JSON.stringify(result, null, 2), code: 0 };
    }
    // retro durable-decision sink: upsert one note in tasks/<KEY>/memory.md via ops.
    case "memory": {
      const [key, sub] = pos;
      if (sub !== "add") return { out: "memory subcmd must be 'add'", code: 1 };
      const title = str(opts.title) ?? pos.slice(2).join(" ");
      if (!key || !title) return { out: "memory add needs <KEY> <title> [--note <text>] [--date YYYY-MM-DD]", code: 1 };
      await ops.addTaskMemory(root, key, { title, note: str(opts.note), date: str(opts.date) });
      return { out: `memory ${key}: + ${title}`, code: 0 };
    }
    default:
      return { out: `pm <list|tree|get|next|recent|validate|task|add|claim|owner|plan|reprioritize|reorder|depend|approve|close|drop|expunge|note|retitle|triage|memory|persist|complete|reclassify|plan-step|select|worktree|archive-plans>`, code: cmd ? 1 : 0 };
  }
}

function resolveRoot(): string {
  if (process.env.PM_ROOT) return process.env.PM_ROOT;
  return execSync("git rev-parse --show-toplevel", { encoding: "utf-8" }).trim();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const { out, code } = await runCli(resolveRoot(), process.argv.slice(2));
    console.log(out);
    process.exit(code);
  } catch (e: any) {
    console.error(`error: ${e?.message ?? e}`);
    process.exit(1);
  }
}
