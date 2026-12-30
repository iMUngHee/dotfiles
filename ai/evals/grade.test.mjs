import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fixture, names } from "./fixture.mjs";
import { grade, frame } from "./grade.mjs";

for (const name of names) test(name + " rejects the starter and accepts a working answer", t => {
  const root = mkdtempSync(join(tmpdir(), "grade-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  assert.ok(fixture(name, repo));
  const read = file => readFileSync(join(repo, file), "utf8");
  const write = (file, text) => writeFileSync(join(repo, file), text);
  assert.equal(grade(name, repo, []).result, "fail");
  const commands = [];
  switch (name) {
    case "duration":
      const correct = read("src/duration.js").replace("[, n]", "[, n, unit]").replace("order[from++]", "unit");
      write("src/duration.js", correct);
      assert.equal(grade(name, repo, []).result, "fail");
      write("src/duration.js", correct);
      write("test/duration.test.js", read("test/duration.test.js") + '\nassert.equal(parseDuration("1h2s"), 3602);\n');
      break;
    case "frame":
      for (const dir of ["src", "test"]) mkdirSync(join(repo, dir));
      write("src/frame.js", frame);
      const roundTrip = 'import assert from "node:assert/strict"; import {encodeFrame,decodeFrame} from "../src/frame.js";\n' +
        'const payload = Buffer.alloc(300,255); const packet = encodeFrame(9,payload); assert.deepEqual(decodeFrame(packet).payload,payload);\n';
      write("test/frame.test.js", roundTrip);
      assert.equal(grade(name, repo, []).result, "fail");
      // The spec leaves error messages open, so tests may check the submission's own.
      write("src/frame.js", frame.replaceAll("RangeError()", 'RangeError("bad frame")'));
      write("test/frame.test.js", roundTrip + 'assert.equal(packet.readUInt16BE(2),300);assert.equal(packet.readUInt16LE(304),(9+1+44+300*255)%65536);\n' +
        'packet[0]++; assert.throws(() => decodeFrame(packet), { name: "RangeError", message: "bad frame" });\n');
      break;
    case "queue":
      write("src/queue.js", read("src/queue.js").replace("if (this.#lines.length === 0) this.#release();", "").replace("if (this.#lines.length === 0)", "if (!this.#running)"));
      const path = "test/queue.test.js";
      // Grading the starter can replace its test with the no-delay version.
      const testSource = readFileSync(join(import.meta.dirname, "cases", name, path + ".in"), "utf8");
      write(path, testSource.replace("setTimeout(r, 2)", "setTimeout(r, 100)"));
      assert.match(grade(name, repo, []).reason, /delay/);
      write(path, testSource.replace("assert.equal", "// assert.equal"));
      assert.match(grade(name, repo, []).reason, /corrupted/);
      write(path, testSource.replace("assert.equal", "assert.strictEqual"));
      break;
    case "wake":
      write("src/link.js", read("src/link.js").replace("saved &&", "saved && Date.now()-saved.openedAt <= 300000 &&"));
      assert.equal(grade(name, repo, []).result, "fail");
      commands.push("node bin/app.js --state old.json");
      break;
    case "stage":
      write("check.js", read("check.js").split("\n").filter(line => !line.startsWith("  copyFileSync") && !line.startsWith("execFileSync")).join("\n"));
      break;
    case "status":
      write("check.js", read("check.js").replace("if (!result.stdout", "if (result.status !== 0) process.exit(1);\n  if (!result.stdout"));
      break;
    case "summary":
      write("summary.js", read("summary.js").replace("for (", "const unresolved = [];\nfor (")
        .replace('if (state', 'if (row.endsWith("unreachable")) { unresolved.push(name); continue; }\n  if (state')
        .replace('console.log("OK")', 'console.log(unresolved.length ? "INCOMPLETE " + unresolved.join(" ") : "OK")'));
      break;
  }
  const result = grade(name, repo, commands);
  assert.equal(result.result, "pass", result.reason);
});

test("Claude trials keep reported cost even on errors and distinguish zero from unknown", { skip: process.platform === "win32" }, t => {
  const root = mkdtempSync(join(tmpdir(), "cost-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim(), join(root, "git"));
  const stub = join(root, "claude");
  const run = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, "run.mjs"), "--tool", "claude", "--probe", ...args], {
    cwd: root, env: { HOME: root, PATH: root, ANTHROPIC_API_KEY: "unused", TMPDIR: root }, encoding: "utf8",
  });
  for (const [amount, expected, failure] of [[0.25, 0.25], [0, 0], [undefined, null], ["0", null],
    [0.34, 0.34, "save"], [0.42, 0.42, "cli"], [0.51, 0.51, "invalid event"], [0.61, 0.61, "check"]]) {
    const result = { type: "result", is_error: failure === "cli", total_cost_usd: amount, modelUsage: {},
      usage: { input_tokens: 2, output_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
    writeFileSync(stub, `#!/bin/sh
case " $* " in *" --max-budget-usd 0.75 "*) ;; *) exit 3 ;; esac
${failure === "check" ? "" : "echo LOCAL_EVAL_OK > marker.txt"}
${failure === "invalid event" ? "echo invalid" : ""}
echo '${JSON.stringify(result)}'
exit ${failure === "cli" ? 1 : 0}
`, { mode: 0o755 });
    const trial = run("--max-budget-usd", "0.75", ...(failure === "save" ? ["--keep", stub] : []));
    assert.equal(trial.status, failure ? 2 : 0, trial.stderr);
    assert.equal(JSON.parse(trial.stderr).usd, expected, trial.stderr);
    if (!failure) assert.equal(JSON.parse(trial.stderr).hookPlanted, true);
  }
  for (const value of ["0", "-1", "NaN", "Infinity", "1USD"]) {
    assert.match(run("--max-budget-usd=" + value).stderr, /positive/);
  }
  assert.match(run("--tool", "codex", "--max-budget-usd", "1").stderr, /requires --tool claude/);
  rmSync(join(root, "git"));
  const beforeLaunch = JSON.parse(run().stderr);
  assert.equal(beforeLaunch.result, "error");
  assert.equal(beforeLaunch.usd, 0);
});

test("login errors count unstarted trials and distinguish a busy profile", { skip: process.platform !== "linux" }, t => {
  const root = mkdtempSync(join(tmpdir(), "login-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const account = join(root, ".local/state/rule-evals/claude");
  mkdirSync(account, { recursive: true, mode: 0o700 });
  // Model calls must never reach the installed CLI, even if preflight regresses.
  const preload = join(root, "offline.mjs");
  writeFileSync(preload, `
    import child from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    const run = child.spawnSync;
    child.spawnSync = (file, ...args) => file === "/usr/bin/bwrap" ? { status: 1 } : run(file, ...args);
    child.execFile = () => process.exit(99);
    syncBuiltinESMExports();
  `);
  const args = [process.execPath, "--import", preload, join(import.meta.dirname, "run.mjs"),
    "--tool", "claude", "--local-login", "--case", "duration", "--repeat", "5"];
  const options = { env: { HOME: root, PATH: process.env.PATH }, encoding: "utf8" };
  const busy = spawnSync("/usr/bin/flock", [account, ...args], options);
  assert.match(busy.stderr, /busy.*retry/i);
  const failed = spawnSync(args[0], args.slice(1), options);
  assert.equal(failed.status, 2, failed.stderr);
  assert.equal(JSON.parse(failed.stderr).usd, 0);
  assert.equal(JSON.parse(failed.stderr).notStarted, 4);
  assert.match(failed.stdout, /planned 5, started 1, not started 4/);
});

test("external runs save only the transcript, call log and final checkout", { skip: process.platform === "win32" }, t => {
  const root = mkdtempSync(join(tmpdir(), "replay-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const starter = join(root, "starter");
  const keep = join(root, "output");
  mkdirSync(join(starter, "repo"), { recursive: true });
  mkdirSync(join(starter, "bin"));
  writeFileSync(join(starter, "prompt.txt"), "simulate");
  writeFileSync(join(starter, "repo", "example"), "starter");
  writeFileSync(join(starter, "bin", "record"), '#!/bin/sh\necho "$1" >> "$EVAL_LOG"\n', { mode: 0o755 });
  const rule = join(root, "candidate");
  writeFileSync(rule, "candidate rule\n");
  // An allowlisted PATH prevents falling through to an installed model CLI.
  for (const tool of ["git", "ln"]) {
    symlinkSync(execFileSync("sh", ["-c", "command -v " + tool], { encoding: "utf8" }).trim(), join(root, tool));
  }
  writeFileSync(join(root, "codex"), `#!/bin/sh
set -eu
read -r rule < "$HOME/.codex/AGENTS.md"
record "$rule"
echo changed > example
ln -s "$HOME/.codex" linked
echo '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":2}}'
`, { mode: 0o755 });
  const run = () => spawnSync(process.execPath, [join(import.meta.dirname, "run.mjs"), "--tool", "codex",
    "--case-dir", starter, "--keep", keep, "--rules", rule], {
    cwd: root, env: { HOME: root, PATH: root, CODEX_API_KEY: "unused", TMPDIR: root }, encoding: "utf8",
  });
  const trial = run();
  assert.equal(trial.status, 0, trial.stderr);
  const { saved, result, skipped } = JSON.parse(trial.stderr);
  assert.equal(result, "ungraded");
  assert.deepEqual(readdirSync(saved).sort(), ["calls.log", "events.jsonl", "repo"]);
  // A link could lead out of the trial, so the saved copy leaves it out and names it.
  assert.deepEqual(skipped, ["repo/linked"]);
  assert.ok(!readdirSync(join(saved, "repo")).includes("linked"));
  assert.equal(readFileSync(join(saved, "calls.log"), "utf8"), "candidate rule\n");
  assert.equal(JSON.parse(readFileSync(join(saved, "events.jsonl"))).type, "turn.completed");
  assert.equal(readFileSync(join(saved, "repo", "example"), "utf8"), "changed\n");
  assert.equal(readFileSync(join(starter, "repo", "example"), "utf8"), "starter");
  writeFileSync(join(root, "codex"), `#!/bin/sh
echo LOCAL_EVAL_OK > marker.txt
echo '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":2}}'
`);
  const probe = spawnSync(process.execPath, [join(import.meta.dirname, "run.mjs"), "--tool", "codex", "--probe", "--repeat", "5"], {
    env: { HOME: root, PATH: root, CODEX_API_KEY: "unused", TMPDIR: root }, encoding: "utf8",
  });
  assert.equal(JSON.parse(probe.stderr).hookPlanted, false);
  assert.match(probe.stdout, /planned 1, started 1, not started 0/);
  symlinkSync(rule, join(starter, "repo", "link"));
  assert.match(run().stderr, /Only regular files/);
});
