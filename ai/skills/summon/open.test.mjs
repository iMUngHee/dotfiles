import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const script = join(import.meta.dirname, "open.sh");

function setup(t) {
  if (spawnSync("tmux", ["-V"]).error?.code === "ENOENT") return t.skip("tmux unavailable");

  // A short, private socket path keeps the test off the user's server, including on macOS.
  const tmp = realpathSync(mkdtempSync(process.platform === "darwin" ? "/tmp/summon-" : "/var/tmp/summon-"));
  const env = {
    HOME: tmp, TMUX_TMPDIR: tmp, PATH: tmp + ":" + process.env.PATH, SHELL: "/bin/sh",
    CLAUDE_CONFIG_DIR: tmp, CODEX_HOME: tmp,
    CLAUDE_CODE_MESSAGING_TOKEN: "parent", CLAUDE_CODE_MESSAGING_SOCKET: "parent",
    CLAUDE_PID: "parent", CLAUDE_CODE_CHILD_SESSION: "parent", CLAUDE_FUTURE: "parent",
    CODEX_THREAD_ID: "parent", CODEX_FUTURE: "parent", AI_AGENT: "parent", PAGER_SESSION: "parent",
    GIT_EDITOR: "parent",
  };
  const run = (file, ...args) => execFileSync(file, args, { env, encoding: "utf8", timeout: 8000 }).trim();
  const mux = (...args) => run("tmux", "-L", "summon", ...args);
  t.after(() => {
    spawnSync("tmux", ["-L", "summon", "kill-server"], { env });
    rmSync(tmp, { recursive: true, force: true });
  });

  writeFileSync(join(tmp, ".tmux.conf"), "set -g @user_config loaded\n");
  writeFileSync(join(tmp, "systemctl"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  for (const tool of ["claude", "codex"]) {
    writeFileSync(join(tmp, tool), `#!/bin/sh
{ pwd -P; env; } > "$TMUX_TMPDIR/${tool}.tmp"
printf '%s ' "$@" > "$TMUX_TMPDIR/${tool}.args"
mv "$TMUX_TMPDIR/${tool}.tmp" "$TMUX_TMPDIR/${tool}.out"
exec sleep 60
`, { mode: 0o755 });
  }
  return { tmp, env, run, mux };
}

test("resume starts on a fresh server and refuses failed or ambiguous lookups", (t) => {
  const fixture = setup(t);
  if (!fixture) return;
  const { tmp, env, run, mux } = fixture;
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const key = run("bash", script, "claude", tmp, "first", id);
  assert.equal(mux("list-sessions", "-F", "#{session_name}"), key);
  const other = run("bash", script, "claude", tmp, "other");
  const active = "1" + id.slice(1);
  const resume = () => spawnSync("bash", [script, "claude", tmp, "again", active], { env, encoding: "utf8", timeout: 8000 });
  const sessions = () => mux("list-sessions", "-F", "#{session_name}");
  const original = sessions();
  for (const name of [key, other]) mux("set-option", "-t", "=" + name + ":", "@pager_id", active);
  const duplicate = resume();
  assert.equal(duplicate.status, 1);
  assert.match(duplicate.stderr, /ambiguous/);
  assert.equal(duplicate.stdout, "");
  assert.equal(sessions(), original);

  mux("set-option", "-u", "-t", "=" + other + ":", "@pager_id");
  const real = run("sh", "-c", "command -v tmux");
  writeFileSync(join(tmp, "tmux"), `#!/bin/sh
for arg do
  if [ "$arg" = list-sessions ]; then exit 1; fi
done
exec "$REAL_TMUX" "$@"
`, { mode: 0o755 });
  env.REAL_TMUX = real;
  const failed = resume();
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout, "");
  assert.equal(run(real, "-L", "summon", "list-sessions", "-F", "#{session_name}"), original);
});

test("summon isolates the server and opens one pane per tool, folder and task", async (t) => {
  const fixture = setup(t);
  if (!fixture) return;
  const { tmp, env, run, mux } = fixture;
  const folder = join(tmp, "C#Samples #() #{pane_id} ' $(pwd) \`pwd\`");
  mkdirSync(folder);
  const task = "read #1 $(pwd) \`pwd\`";
  const open = (tool) => run("bash", script, tool, folder, task);
  const first = open("claude");
  assert.match(first, /^[0-9a-f]{16}$/);
  assert.equal(open("claude"), first);
  // The second one is opened from a session with other account folders.
  const { CLAUDE_CONFIG_DIR, ...other } = { ...env, CODEX_HOME: join(tmp, "other") };
  const second = execFileSync("bash", [script, "codex", folder, task], { env: other, encoding: "utf8", timeout: 8000 }).trim();
  assert.notEqual(first, second);
  assert.deepEqual(mux("list-sessions", "-F", "#{session_name}").split("\n").sort(), [first, second].sort());
  assert.equal(mux("show-options", "-gqv", "@user_config"), "");
  if (process.platform === "linux") {
    // tmux-continuum counts every command starting with "tmux" as a competing server.
    const pid = mux("display-message", "-p", "#{pid}");
    assert.doesNotMatch(run("ps", "-p", pid, "-o", "command="), /^tmux/);
  }
  assert.equal(mux("show-options", "-gv", "mouse"), "on");
  assert.equal(mux("show-options", "-sv", "extended-keys"), "always");
  const features = mux("show-options", "-sv", "terminal-features").split("\n");
  assert.ok(features.includes("*:extkeys"));
  assert.ok(features.includes("xterm-256color:RGB"));
  assert.equal(mux("show-options", "-sv", "default-terminal"), "tmux-256color");
  assert.equal(mux("show-options", "-sv", "set-clipboard"), "on");
  assert.equal(mux("show-options", "-gwv", "allow-passthrough"), "on");
  assert.equal(mux("show-options", "-gv", "prefix"), "C-s");
  assert.match(mux("list-keys", "-T", "prefix", "d"), /detach-client/);
  mux("set-option", "-t", "=" + first + ":", "@pager_id", "sample");
  assert.equal(mux("show-options", "-qv", "-t", "=" + first + ":", "@pager_id"), "sample");
  assert.equal(mux("show-options", "-qv", "-t", "=" + second + ":", "@pager_id"), "");

  assert.doesNotMatch(mux("show-environment", "-g"), /=parent$/m);
  const accounts = { claude: ["CLAUDE_CONFIG_DIR=" + tmp, "CODEX_HOME=" + tmp], codex: ["CODEX_HOME=" + other.CODEX_HOME] };
  for (const tool of ["claude", "codex"]) {
    const report = join(tmp, tool + ".tmp");
    const ready = join(tmp, tool + ".out");
    for (let i = 0; i < 100 && !existsSync(ready); i++) await delay(25);
    assert.ok(!existsSync(report));
    const [cwd, ...lines] = readFileSync(ready, "utf8").split("\n");
    assert.equal(cwd, folder);
    assert.deepEqual(lines.filter((line) => /=parent$/.test(line)), []);
    assert.deepEqual(lines.filter((line) => /^(CLAUDE|CODEX)/.test(line)).sort(), accounts[tool]);
    assert.equal(readFileSync(join(tmp, tool + ".args"), "utf8").trim(), "");
  }

  // An ended session opens again under its ID, whatever the task is called this time.
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  for (const [tool, args] of [["claude", `--resume ${id}`], ["codex", `resume ${id}`]]) {
    rmSync(join(tmp, tool + ".args"));
    const key = run("bash", script, tool, folder, "again", id);
    assert.ok(![first, second].includes(key));
    assert.equal(run("bash", script, tool, tmp, "once more", id), key);
    const shown = () => existsSync(join(tmp, tool + ".args")) && readFileSync(join(tmp, tool + ".args"), "utf8").trim();
    for (let i = 0; i < 100 && !shown(); i++) await delay(25);
    assert.equal(shown(), args);
  }
  mux("set-option", "-t", "=" + first + ":", "@pager_id", "1" + id.slice(1));
  assert.equal(run("bash", script, "claude", folder, "still open", "1" + id.slice(1)), first);
  for (const bad of ["", "--help", `${id} x`]) assert.equal(spawnSync("bash", [script, "claude", folder, task, bad], { env }).status, 2, bad);
});
