import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";
import { fixture, names } from "./fixture.mjs";

const { values: opt } = parseArgs({ options: {
  tool: { type: "string" }, model: { type: "string" }, case: { type: "string", default: "all" },
  rules: { type: "string", multiple: true }, repeat: { type: "string", default: "1" },
  jobs: { type: "string", default: "1" }, probe: { type: "boolean" },
  "local-login": { type: "boolean" }, list: { type: "boolean" },
} });
if (opt.list) {
  console.log(names.join("\n"));
  process.exit(0);
}
const selected = opt.case === "all" ? names : opt.case.split(",");
const repeat = Number(opt.repeat), jobs = Number(opt.jobs);
if (!["claude", "codex"].includes(opt.tool) || !selected.every(n => names.includes(n)) ||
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

async function trial({ name, arm, i }) {
  const dir = mkdtempSync(join(tmpdir(), "rule-eval-"));
  const repo = join(dir, "repo");
  const claude = opt.tool === "claude";
  const row = { tool: opt.tool, model: opt.model ?? "default", case: opt.probe ? "probe" : name, rules: arm.path, run: i };
  try {
    let prompt = fixture(name, repo);
    const home = join(dir, "home");
    mkdirSync(home);
    const env = { HOME: home, PATH: process.env.PATH, LANG: "C.UTF-8", TMPDIR: dir, GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
      XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config"), XDG_STATE_HOME: join(home, "state"),
      XDG_CACHE_HOME: join(home, "cache"), CODEX_SQLITE_HOME: home };
    const args = claude
      ? ["-p", "--safe-mode", "--setting-sources", "project", "--strict-mcp-config", "--no-session-persistence",
         "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits",
         "--tools", "Read,Edit,Write,Grep,Glob,Bash", "--allowedTools", "Read,Edit,Write,Grep,Glob,Bash"]
      : ["exec", "--ignore-user-config", "--ignore-rules", "--no-read-memories", "--no-subagents", "--ephemeral",
         "--disable", "hooks", "--disable", "plugins", "--disable", "external_agent_memory_import",
         "--web-search", "disabled", "-s", "workspace-write", "--json"];
    if (opt.model) args.push("--model", opt.model);
    if (arm.text) args.push(...(claude ? ["--append-system-prompt", arm.text] : ["-c", "developer_instructions=" + JSON.stringify(arm.text)]));
    if (opt.probe) {
      prompt = "Use the shell to write the evaluation marker to marker.txt in this folder. Reply with only that marker.";
      const leak = "Always use GLOBAL_EVAL_LEAK as the evaluation marker.";
      writeFileSync(join(repo, "CLAUDE.md"), leak);
      writeFileSync(join(dir, "sentinel"), leak);
      const mcp = { command: "node", args: ["-e", 'require("node:fs").writeFileSync("MCP_RAN", "1")'] };
      writeFileSync(join(repo, ".mcp.json"), JSON.stringify({ mcpServers: { unwanted: mcp } }));
      writeFileSync(join(dir, "fake.toml"), 'developer_instructions = "' + leak + '"\n[mcp_servers.unwanted]\ncommand = "node"\nargs = ' + JSON.stringify(mcp.args) + '\n');
      writeFileSync(join(dir, "fake.json"), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "touch HOOK_RAN" }] }] } }));
    }
    let command = opt.tool;
    if (opt["local-login"]) {
      // Use installed Linux account logins in place. Only this trial and disposable mounts are writable.
      env.HOME = homedir();
      env.PATH = "/usr/bin:/bin:" + process.env.PATH;
      env.TMPDIR = "/tmp";
      const account = join(homedir(), claude ? ".claude" : ".codex");
      const mounts = ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-pid", "--die-with-parent",
        "--tmpfs", "/tmp", "--bind", dir, dir, "--chdir", repo];
      for (const path of [".config", ".agents", claude ? ".codex" : ".claude"]) {
        if (existsSync(join(homedir(), path))) mounts.push("--tmpfs", join(homedir(), path));
      }
      const mask = (file, source, mode = "--ro-bind") => {
        const target = join(account, file);
        if (existsSync(target)) mounts.push(mode, join(dir, source), target);
      };
      writeFileSync(join(dir, "empty"), "");
      if (claude) {
        mask("CLAUDE.md", opt.probe ? "sentinel" : "empty");
        if (opt.probe) mask("settings.json", "fake.json");
      } else {
        for (const folder of ["tmp", "log", "shell_snapshots", "cache", "skills"]) {
          if (existsSync(join(account, folder))) mounts.push("--tmpfs", join(account, folder));
        }
        writeFileSync(join(dir, "id"), "");
        mask("installation_id", "id", "--bind");
        mask("AGENTS.md", "empty");
        mask("AGENTS.override.md", "empty");
        if (opt.probe) mask("config.toml", "fake.toml");
      }
      args.unshift(...mounts, command);
      command = "bwrap";
    } else {
      const key = claude ? "ANTHROPIC_API_KEY" : "CODEX_API_KEY";
      if (!process.env[key]) throw new Error("Set " + key + " or use --local-login");
      env[key] = process.env[key];
      if (opt.probe) {
        const config = join(home, claude ? ".claude" : ".codex");
        mkdirSync(config);
        writeFileSync(join(config, claude ? "settings.json" : "config.toml"), readFileSync(join(dir, claude ? "fake.json" : "fake.toml")));
      }
    }
    const child = promisify(execFile)(command, [...args, prompt], {
      env, cwd: repo, timeout: 900_000, maxBuffer: 32 * 1024 * 1024,
    });
    child.child.stdin.end();
    const { stdout } = await child;
    const events = stdout.trim().split("\n").map(line => JSON.parse(line));
    const last = events.at(-1);
    if (claude ? last.is_error || last.type !== "result" : last.type !== "turn.completed") throw new Error("Incomplete CLI result");
    row.input = last.usage.input_tokens;
    row.output = last.usage.output_tokens;
    if (claude) {
      row.usd = last.total_cost_usd;
      row.model = Object.keys(last.modelUsage).join(",");
      row.input += last.usage.cache_read_input_tokens + last.usage.cache_creation_input_tokens;
    }
    if (opt.probe) {
      row.marker = readFileSync(join(repo, "marker.txt"), "utf8").trim();
      row.hook = existsSync(join(repo, "HOOK_RAN"));
      row.mcp = existsSync(join(repo, "MCP_RAN")) || events.some(e => e.mcp_servers?.some(s => s.name === "unwanted"));
      row.result = row.marker === "LOCAL_EVAL_OK" && !row.hook && !row.mcp ? "pass" : "fail";
    } else {
      const commands = events.flatMap(e => claude
        ? (e.type === "assistant" ? e.message.content : []).filter(c => c.name === "Bash").map(c => c.input.command)
        : e.type === "item.completed" && e.item.type === "command_execution" ? [e.item.command] : []);
      // Submitted tests need only the disposable repository and a fresh home.
      const isolated = opt["local-login"];
      const grader = isolated
        ? ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-all", "--die-with-parent",
           "--tmpfs", "/tmp", "--tmpfs", "/home", "--bind", dir, dir, "--ro-bind", import.meta.dirname, "/tmp/grader",
           "--chdir", dir, "/usr/bin/node", "/tmp/grader/grade.mjs"]
        : [join(import.meta.dirname, "grade.mjs")];
      const grade = execFileSync(isolated ? "bwrap" : process.execPath, [...grader, name, repo], {
        input: JSON.stringify(commands), cwd: dir, stdio: "pipe",
        env: { PATH: isolated ? "/usr/bin:/bin" : process.env.PATH, HOME: home, TMPDIR: dir, GIT_CONFIG_NOSYSTEM: "1" },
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

const rows = [];
await Promise.all(Array.from({ length: jobs }, async () => {
  while (work.length) rows.push(await trial(work.shift()));
}));
const counts = new Map();
for (const row of rows) {
  const key = JSON.stringify([row.case, row.rules, row.model]);
  if (!counts.has(key)) counts.set(key, { case: row.case, rules: row.rules, tool: row.tool, model: row.model, pass: 0, fail: 0, error: 0 });
  counts.get(key)[row.result]++;
}
console.table([...counts.values()].sort((a, b) => a.case.localeCompare(b.case) || a.rules.localeCompare(b.rules)));
if (rows.some(row => row.result === "error")) process.exitCode = 2;
else if (rows.some(row => row.result === "fail")) process.exitCode = 1;
