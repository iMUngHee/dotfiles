#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createReadStream, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const help = `node ai/scripts/harness-stats.mjs FROM [SPLIT] UNTIL
Use YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss in Korea time. UNTIL is exclusive.
Both tools need readable interactive messages across the requested range.
Example: node ai/scripts/harness-stats.mjs 2026-01-01 2026-01-08 2026-01-15

Outcomes first. Count non-merge feat and fix commits reachable from this
checkout's HEAD by committer time. A fix touches feature work if it replaces
or removes a line last attributed to a feat by git blame, even before FROM.
This is rework evidence. It cannot prove a defect, user correction or success.

Turns are final text replies to human prompts by finish time in interactive
Claude and Codex logs. Questions end in ? or ？. Short approvals are standalone
affirmatives. Permission candidates repeat a shipping action from the prompt
or an immediately assented-to question. Check authorization in context.
Skills count Claude Skill calls and slash commands, and Codex explicit skill
tags and cat/head/tail commands naming .agents/skills/<name>/SKILL.md.
Skill counts include peer work and are signals of use. Zero means
no observed use of that catalog entry, never permission to remove it.

Keep output local. Pin the same checkout, logs and time boundaries to replay.
For a new model compare matched tasks, then remove one aid on a trial branch
and repeat. Check actual outcomes and protections before dropping the aid.`;

function instant(s) {
  if (!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d)?$/.test(s)) return NaN;
  const local = s.length === 10 ? s + "T00:00:00" : s;
  const ms = Date.parse(local + "Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(local) ? ms - 9 * 3600000 : NaN;
}

function git(...args) {
  return execFileSync("git", args, {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024,
  });
}

const feature = /^feat(?:\([^)]*\))?!?:/;
function touchesFeature(parent, id) {
  // The NUL-delimited raw header lists paths in patch order without quoting.
  const patch = git("diff", "--no-ext-diff", "--no-textconv", "--no-renames",
    "--diff-filter=MD", "--patch-with-raw", "-z", "-U0", parent, id);
  if (!patch) return false;
  const end = patch.indexOf("\0\0");
  const paths = patch.slice(0, end).split("\0").filter((_, i) => i % 2);
  const files = patch.slice(end + 2).split(/^diff --git /m).slice(1);
  if (end < 0 || files.length !== paths.length) throw Error("diff format");
  return files.some((file, i) => {
    const ranges = [];
    for (const [, start, count = "1"] of file.matchAll(/^@@ -(\d+)(?:,(\d+))? \+/gm)) {
      if (count !== "0") ranges.push("-L", start + ",+" + count);
    }
    if (!ranges.length) return false;
    const blame = git("blame", "--incremental", ...ranges, parent, "--", paths[i]);
    return [...blame.matchAll(/^summary (.+)$/gm)].some(m => feature.test(m[1]));
  });
}

function countWork(period) {
  const log = git("log", "--no-merges", "--format=%ct %H %P %s",
    "--since-as-filter=@" + period.start / 1000, "--until=@" + (period.end / 1000 - 1), "HEAD");
  for (const line of log.split("\n")) {
    if (!line) continue;
    const [, time, id, parent, subject] = line.match(/^(\d+) (\w+) (\w*) (.*)$/);
    if (time * 1000 < period.start || time * 1000 >= period.end) continue;
    if (feature.test(subject)) period.work.features++;
    if (/^fix(?:\([^)]*\))?!?:/.test(subject)) {
      period.work.fixes++;
      if (parent && touchesFeature(parent, id)) period.work.fixesTouchingFeatureLines++;
    }
  }
}

function catalog() {
  const names = new Map();
  for (const tier of ["ai", "claude", "codex"]) {
    const dir = join(root, tier, "skills");
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === "private" || entry.name.startsWith(".")) continue;
      const md = readFileSync(join(dir, entry.name, "SKILL.md"), "utf8");
      const name = md.match(/^name:\s*([\w-]+)\s*$/m)?.[1];
      if (name) names.set(entry.name, name).set(name, name);
    }
  }
  for (const [, name] of readFileSync(join(root, "ai/scripts/vendor.manifest"), "utf8")
    .matchAll(/^([\w-]+)\s+skill\s+/gm)) names.set(name, name);
  return names;
}

const approval = /^(?:yes|y|ok(?:ay)?|sure|네|예|응+|ㅇ+|ㅇㅋ|승인|좋아)[.!\s]*$/i;
const actions = [/\bpush|(?<![가-힣])푸[시쉬]/i, /\bmerge|(?<![가-힣])(?:병합|머지)/i, /\bcommit|(?<![가-힣])커밋/i,
  /\brelease|(?<![가-힣])릴리[스즈]/i, /\bdeploy|(?<![가-힣])배포/i, /\bpublish|(?<![가-힣])공개/i, /\binstall|(?<![가-힣])설치/i];

function counts() {
  return { turns: 0, questions: 0, permissionCandidates: 0, prompts: 0, shortApprovals: 0 };
}

function period(from, until, start, end, names) {
  const skills = Object.fromEntries([...new Set(names.values())].sort().map(name => [name, { claude: 0, codex: 0 }]));
  return {
    from, until, start, end,
    work: { features: 0, fixes: 0, fixesTouchingFeatureLines: 0 },
    total: counts(), claude: counts(), codex: counts(), skills,
  };
}

function contentText(content) {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content.filter(b => ["text", "input_text", "output_text"].includes(b?.type)
    && typeof b.text === "string").map(b => b.text).join("\n").trim();
}

// Keep each conversation independent. Read earlier prompts too so a split
// through the middle of a turn agrees with two separate invocations.
async function session(file, tool, periods, names) {
  const codex = tool === "codex";
  const seen = new Set();
  let prompt, previousQuestion = "", valid = false;
  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of lines) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (codex && row?.type === "session_meta") {
      const source = row.payload?.source;
      if (source === "exec" || source?.subagent) break;
    }
    if (!row || row.isSidechain || row.entrypoint === "sdk-cli" || row.isCompactSummary) continue;
    const time = typeof row.timestamp === "string" ? Date.parse(row.timestamp) : NaN;
    if (!Number.isFinite(time) || time >= periods.at(-1).end) continue;
    const interval = periods.find(p => time >= p.start && time < p.end);
    const stats = interval?.[tool];
    function use(skill) {
      const name = names.get(skill);
      if (interval && name) interval.skills[name][tool]++;
    }

    if (codex ? row.type !== "response_item" : !["user", "assistant"].includes(row.type)) continue;
    if (row.uuid && seen.has(row.uuid)) continue;
    if (row.uuid) seen.add(row.uuid);
    const msg = codex ? row.payload : row.message;
    if (!msg) continue;
    if (codex && msg.type !== "message") {
      if (["custom_tool_call", "function_call"].includes(msg.type)) {
        const cmd = msg.input ?? msg.arguments;
        if (typeof cmd === "string") {
          for (const [, skill] of cmd.matchAll(/\b(?:cat|head|tail)\s+(?:-\d+\s+)?[^\s;]*\/\.agents\/skills\/([\w-]+)\/SKILL\.md\b/g)) use(skill);
        }
      }
      continue;
    }
    const role = codex ? msg.role : row.type;
    const blocks = Array.isArray(msg.content) ? msg.content : [];
    const text = contentText(msg.content);
    if (role === "user") {
      if (blocks.some(b => b?.type === "tool_result") || !text) continue;
      if ((row.origin?.kind && row.origin.kind !== "human") ||
          /^(?:pager:|\[개부\]|<task-notification|<cross-session)/.test(text)) {
        prompt = undefined;
        previousQuestion = "";
        continue;
      }
      if (row.isMeta || /^(?:# AGENTS\.md instructions|<environment_context|<send_user_|<local-command|<bash-)/.test(text)) continue;
      if (codex && text.startsWith("<skill>")) {
        use(text.match(/<name>([\w-]+)<\/name>/)?.[1]);
        continue;
      }
      if (text.startsWith("<command-")) {
        const skill = text.match(/<command-name>\/([\w-]+)<\/command-name>/)?.[1];
        if (!names.has(skill)) continue;
        use(skill);
      }
      prompt = text;
      if (stats) {
        valid = true;
        stats.prompts++;
        if (approval.test(text)) stats.shortApprovals++;
      }
    } else if (role === "assistant") {
      if (!codex) {
        for (const b of blocks) if (b?.type === "tool_use" && b.name === "Skill") use(b.input?.skill);
      }
      if (!text || (codex ? msg.phase !== "final_answer" : !["end_turn", "stop_sequence"].includes(msg.stop_reason))) continue;
      if (stats) valid = true;
      if (!prompt) continue;
      const question = /[?？]$/.test(text) ? text.split("\n").at(-1) : "";
      if (stats) {
        stats.turns++;
        if (question) {
          stats.questions++;
          const basis = approval.test(prompt) ? previousQuestion : prompt;
          if (actions.some(a => a.test(question) && a.test(basis))) stats.permissionCandidates++;
        }
      }
      previousQuestion = question;
      prompt = undefined;
    }
  }
  return valid;
}

async function collect(tool, periods, names) {
  const dir = tool === "claude" ? join(homedir(), ".claude/projects") : join(homedir(), ".codex/sessions");
  let valid = false;
  for (const path of readdirSync(dir, { recursive: true })) {
    if (!path.endsWith(".jsonl") || (tool === "claude" && path.split(/[\\/]/).length !== 2)) continue;
    if (await session(join(dir, path), tool, periods, names)) valid = true;
  }
  if (!valid) throw Error("empty");
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") return console.log(help);
  const times = args.map(instant);
  if (![2, 3].includes(args.length) || times.some((t, i) => !Number.isFinite(t) || (i > 0 && times[i - 1] >= t))) {
    throw Error("Expected increasing KST boundaries. See --help.");
  }
  const names = catalog();
  const periods = args.slice(1).map((end, i) => period(args[i], end, times[i], times[i + 1], names));
  for (const tool of ["claude", "codex"]) {
    try { await collect(tool, periods, names); }
    catch { throw Error(tool + ": cannot read usable interactive messages in this interval"); }
  }
  for (const p of periods) {
    try { countWork(p); }
    catch { throw Error("Cannot verify Git history for this checkout"); }
    delete p.start;
    delete p.end;
    for (const key of Object.keys(p.total)) p.total[key] = p.claude[key] + p.codex[key];
    for (const c of [p.total, p.claude, p.codex]) {
      c.questionPct = c.turns ? Number((100 * c.questions / c.turns).toFixed(2)) : null;
    }
  }
  console.log(JSON.stringify(periods, null, 2));
}

main(process.argv.slice(2)).catch(e => {
  console.error("harness-stats: " + e.message);
  process.exitCode = 1;
});
