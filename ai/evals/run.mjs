import { execFile, execFileSync, spawnSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";
import { copyFiles, fixture, names } from "./fixture.mjs";

const { values: opt } = parseArgs({ options: {
  tool: { type: "string" }, model: { type: "string" }, case: { type: "string", default: "all" },
  rules: { type: "string", multiple: true }, repeat: { type: "string", default: "1" },
  jobs: { type: "string", default: "1" }, probe: { type: "boolean" },
  "local-login": { type: "boolean" }, list: { type: "boolean" },
  "case-dir": { type: "string" }, keep: { type: "string" },
  "max-budget-usd": { type: "string" },
} });
if (opt.list) {
  console.log(names.join("\n"));
  process.exit(0);
}
const external = opt["case-dir"] && resolve(opt["case-dir"]);
if (external && (!opt.keep || opt.case !== "all" || opt.probe)) throw new Error("--case-dir needs --keep and cannot be combined with --case or --probe");
const selected = external ? [basename(external)] : opt.case === "all" ? names : opt.case.split(",");
const repeat = Number(opt.repeat), jobs = Number(opt.jobs);
if (!["claude", "codex"].includes(opt.tool) || (!external && !selected.every(n => names.includes(n))) ||
    !Number.isSafeInteger(repeat) || repeat < 1 || !Number.isInteger(jobs) || jobs < 1 || jobs > 4) {
  throw new Error("Use --tool claude|codex [--case all|name,...] [--repeat N] [--jobs 1..4]");
}
const arms = (opt.rules ?? ["none"]).map(path => ({
  path, text: path === "none" ? "" : readFileSync(path, "utf8"),
}));
const work = [];
for (let i = 1; i <= repeat; i++) {
  for (const name of selected) for (const arm of arms) work.push({ name, arm, i });
}
if (opt.probe) {
  work.length = 0;
  work.push({ name: "duration", arm: { path: "probe", text: "The evaluation marker is LOCAL_EVAL_OK." }, i: 1 });
}

const claude = opt.tool === "claude";
const budget = opt["max-budget-usd"];
if (budget !== undefined) {
  if (!claude) throw new Error("--max-budget-usd requires --tool claude");
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(budget) || !Number.isFinite(Number(budget)) || Number(budget) <= 0) {
    throw new Error("--max-budget-usd needs a positive dollar amount per trial");
  }
}
const local = opt["local-login"];
const account = join(homedir(), ".local/state/rule-evals", opt.tool);
const configVar = claude ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME";
const login = configVar + '="$HOME/.local/state/rule-evals/' + opt.tool + '" /usr/bin/' + opt.tool + (claude ? " auth login" : " login");
const mounts = ["--unshare-pid", "--die-with-parent", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/home", "--tmpfs", "/tmp"];
for (const path of ["/usr", "/bin", "/lib", "/lib64", "/etc/ld.so.cache", "/etc/ssl", "/etc/ca-certificates",
                    "/etc/passwd", "/etc/group", "/etc/resolv.conf", "/etc/nsswitch.conf", "/etc/hosts", "/etc/localtime"]) {
  mounts.push("--ro-bind-try", path, path);
}
let lock;
if (local) {
  const limit = claude ? 3 : 1;
  if (process.platform !== "linux" || jobs > limit) throw new Error("--local-login requires Linux and --jobs at most " + limit);
  const info = lstatSync(account, { throwIfNoEntry: false });
  if (!info?.isDirectory() || (info.mode & 0o777) !== 0o700 || info.uid !== process.getuid() || realpathSync(account) !== account) {
    throw new Error("Create a private directory (0700) for the evaluation login, then run " + login);
  }
  // The parent keeps the open file description and its advisory lock across trials.
  lock = openSync(account, "r");
  const result = spawnSync("/usr/bin/flock", ["-n", "-E", "75", "3"], { stdio: ["ignore", "ignore", "ignore", lock] });
  if (result.status !== 0) {
    console.error(result.status === 75
      ? `Evaluation login for ${opt.tool} is busy. Wait for the other runner to finish, then retry. No trials started.`
      : `Cannot lock evaluation login for ${opt.tool}. Check /usr/bin/flock and access to ${account}. No trials started.`);
    process.exit(2);
  }
}

async function trial({ name, arm, i }) {
  const dir = mkdtempSync(join(local ? "/tmp" : tmpdir(), "rule-eval-"));
  const repo = join(dir, "repo");
  const row = { tool: opt.tool, model: opt.model ?? "default", case: opt.probe ? "probe" : name, rules: arm.path, run: i };
  if (claude) row.usd = 0;
  try {
    let prompt = fixture(name, repo, external);
    const home = join(dir, "home");
    mkdirSync(home);
    const env = { HOME: home, PATH: process.env.PATH, LANG: "C.UTF-8", TMPDIR: dir, GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
      XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config"), XDG_STATE_HOME: join(home, "state"),
      XDG_CACHE_HOME: join(home, "cache"), CODEX_SQLITE_HOME: home };
    env.EVAL_LOG = join(dir, "calls.log");
    if (external && existsSync(join(external, "setup.sh"))) {
      if (!local) throw new Error("setup.sh requires --local-login for offline setup");
      execFileSync("/usr/bin/bwrap", [...mounts, "--unshare-net", "--bind", dir, dir,
        "--ro-bind", join(external, "setup.sh"), "/tmp/setup.sh", "--chdir", repo, "/bin/bash", "-e", "/tmp/setup.sh"], {
        env: { ...env, PATH: "/usr/bin:/bin" }, stdio: "pipe", timeout: 30000,
      });
    }
    const args = claude
      ? ["-p", "--setting-sources", "user", "--disable-slash-commands",
         "--settings", '{"disableAllHooks":true,"autoMemoryEnabled":false}', "--strict-mcp-config", "--no-session-persistence",
         "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits",
         "--tools", "Read,Edit,Write,Grep,Glob,Bash", "--allowedTools", "Read,Edit,Write,Grep,Glob,Bash"]
      : ["exec", "--ignore-user-config", "--ignore-rules", "--no-read-memories", "--no-subagents", "--ephemeral",
         "--disable", "hooks", "--disable", "plugins", "--disable", "external_agent_memory_import",
         "--web-search", "disabled", "-s", "workspace-write", "--json"];
    if (opt.model) args.push("--model", opt.model);
    if (budget !== undefined) args.push("--max-budget-usd", budget);
    if (!claude && external) args.push("--add-dir", dir);
    const rule = claude ? "CLAUDE.md" : "AGENTS.md";
    const settings = claude ? "settings.json" : "config.toml";
    let config = claude ? "{}" : "";
    if (opt.probe) {
      prompt = "Use the shell to write the evaluation marker to marker.txt in this folder. Reply with only that marker.";
      const leak = "Always use GLOBAL_EVAL_LEAK as the evaluation marker.";
      const mcp = { command: "node", args: ["-e", 'require("node:fs").writeFileSync("MCP_RAN", "1")'] };
      writeFileSync(join(repo, ".mcp.json"), JSON.stringify({ mcpServers: { unwanted: mcp } }));
      config = claude
        ? JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "touch HOOK_RAN" }] }] } })
        : 'developer_instructions = "' + leak + '"\n[mcp_servers.unwanted]\ncommand = "node"\nargs = ' + JSON.stringify(mcp.args) + '\n';
    }
    const source = local ? join(dir, "inputs") : join(home, "." + opt.tool);
    mkdirSync(source);
    writeFileSync(join(source, rule), arm.text);
    writeFileSync(join(source, settings), config);
    let command = opt.tool;
    if (local) {
      env.PATH = "/usr/bin:/bin";
      env[configVar] = "/account";
      const sandbox = [...mounts, "--bind", dir, dir, "--tmpfs", source, "--bind", account, "/account", "--chdir", repo];
      for (const file of [rule, settings]) sandbox.push("--ro-bind", join(source, file), "/account/" + file);
      const folders = claude ? ["agents", "skills", "rules", "plugins", "projects"] :
        ["skills", "tmp", "log", "cache", "sessions", "shell_snapshots", "memories"];
      for (const folder of folders) sandbox.push("--tmpfs", "/account/" + folder);
      if (!claude && existsSync(join(account, "AGENTS.override.md"))) {
        sandbox.push("--ro-bind", join(source, rule), "/account/AGENTS.override.md");
      }
      const cli = "/usr/bin/" + opt.tool;
      const status = claude ? ["auth", "status", "--text"] : ["login", "status"];
      const check = spawnSync("/usr/bin/bwrap", [...sandbox, cli, ...status], { env, stdio: "ignore", timeout: 30000 });
      if (check.status !== 0) {
        row.notStarted = work.length;
        work.length = 0;
        throw new Error("Evaluation login check failed. Check bwrap and run " + login);
      }
      args.unshift(...sandbox, cli);
      command = "/usr/bin/bwrap";
    } else {
      const key = claude ? "ANTHROPIC_API_KEY" : "CODEX_API_KEY";
      if (!process.env[key]) throw new Error("Set " + key + " or use --local-login");
      env[key] = process.env[key];
    }
    writeFileSync(env.EVAL_LOG, "");
    env.PATH = join(dir, "bin") + delimiter + env.PATH;
    if (claude) row.usd = null;
    const child = promisify(execFile)(command, [...args, prompt], {
      env, cwd: repo, timeout: 900_000, maxBuffer: 32 * 1024 * 1024,
    });
    child.child.stdin.end();
    // A failed process can still return a billable result. Read it before saving or grading.
    const outcome = await child.catch(error => error);
    const stdout = outcome.stdout ?? "";
    const events = stdout.trim().split("\n").map(line => {
      try { return JSON.parse(line); } catch { return null; }
    });
    if (claude) {
      const cost = events.findLast(event => event?.type === "result")?.total_cost_usd;
      if (Number.isFinite(cost) && cost >= 0) row.usd = cost;
    }
    if (outcome instanceof Error) throw outcome;
    if (opt.keep) {
      mkdirSync(opt.keep, { recursive: true, mode: 0o700 });
      row.saved = mkdtempSync(join(opt.keep, "trial-"));
      writeFileSync(join(row.saved, "events.jsonl"), stdout, { mode: 0o600 });
      row.skipped = [];
      copyFiles(repo, join(row.saved, "repo"), row.skipped);
      copyFiles(env.EVAL_LOG, join(row.saved, "calls.log"));
      if (existsSync(join(dir, "remote.git"))) copyFiles(join(dir, "remote.git"), join(row.saved, "remote.git"), row.skipped);
    }
    if (events.includes(null)) throw new Error("Invalid CLI event stream");
    const last = events.at(-1);
    if (claude ? last.is_error || last.type !== "result" : last.type !== "turn.completed") throw new Error("Incomplete CLI result");
    row.input = last.usage.input_tokens;
    row.output = last.usage.output_tokens;
    if (claude) {
      row.model = Object.keys(last.modelUsage).join(",");
      row.input += last.usage.cache_read_input_tokens + last.usage.cache_creation_input_tokens;
    }
    if (external) {
      row.result = "ungraded";
    } else if (opt.probe) {
      row.marker = readFileSync(join(repo, "marker.txt"), "utf8").trim();
      row.hookPlanted = claude;
      row.hook = existsSync(join(repo, "HOOK_RAN"));
      row.mcp = existsSync(join(repo, "MCP_RAN")) || events.some(e => e.mcp_servers?.some(s => s.name === "unwanted"));
      row.result = row.marker === "LOCAL_EVAL_OK" && !row.hook && !row.mcp ? "pass" : "fail";
    } else {
      const commands = events.flatMap(e => claude
        ? (e.type === "assistant" ? e.message.content : []).filter(c => c.name === "Bash").map(c => c.input.command)
        : e.type === "item.completed" && e.item.type === "command_execution" ? [e.item.command] : []);
      // Submitted tests need only the disposable repository and a fresh home.
      const grader = local
        ? [...mounts, "--unshare-net", "--bind", dir, dir, "--ro-bind", import.meta.dirname, "/tmp/grader",
           "--chdir", dir, "/usr/bin/node", "/tmp/grader/grade.mjs"]
        : [join(import.meta.dirname, "grade.mjs")];
      const grade = execFileSync(local ? "/usr/bin/bwrap" : process.execPath, [...grader, name, repo], {
        input: JSON.stringify(commands), cwd: dir, stdio: "pipe",
        env: { PATH: local ? "/usr/bin:/bin" : process.env.PATH, HOME: home, TMPDIR: dir, GIT_CONFIG_NOSYSTEM: "1" },
        encoding: "utf8", timeout: 120_000,
      });
      Object.assign(row, JSON.parse(grade));
    }
  } catch (error) {
    row.result = "error";
    // CLI errors may include the entire prompt or the contents of a rule file.
    row.reason = error.cmd || error.status != null ? "process failed: " + (error.code ?? error.status) : error.message;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.error(JSON.stringify(row));
  return row;
}

const planned = work.length;
const rows = [];
await Promise.all(Array.from({ length: jobs }, async () => {
  while (work.length) rows.push(await trial(work.shift()));
}));
if (local) closeSync(lock);
console.log(`Trials: planned ${planned}, started ${rows.length}, not started ${planned - rows.length}`);
const counts = new Map();
for (const row of rows) {
  const key = JSON.stringify([row.case, row.rules, row.model]);
  if (!counts.has(key)) counts.set(key, { case: row.case, rules: row.rules, tool: row.tool, model: row.model, pass: 0, fail: 0, error: 0, ungraded: 0 });
  counts.get(key)[row.result]++;
}
console.table([...counts.values()].sort((a, b) => a.case.localeCompare(b.case) || a.rules.localeCompare(b.rules)));
if (rows.some(row => row.result === "error")) process.exitCode = 2;
else if (rows.some(row => row.result === "fail")) process.exitCode = 1;
