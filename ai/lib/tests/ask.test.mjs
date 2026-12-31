import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const repo = join(import.meta.dirname, "../../..");
const script = join(repo, "ai/lib/ask.sh");
const question = "$(touch marker) `touch backtick` 'quote' \"double\"\nEOF\nPROMPT_DIR\n$HOME\n";

function invoke(t, mode, status = 0) {
  const cwd = mkdtempSync(join(tmpdir(), "ask path "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  // Never reach a CLI, even on a machine with both installed.
  const run = (...args) => spawnSync("bash", ["-c", `
    timeout() { printf '%s\\n' "$@" >&2; cat; return "${status}"; }
    gtimeout() { timeout "$@"; }
    codex() { exit 99; }
    claude() { exit 99; }
    export -f timeout gtimeout codex claude
    export TMPDIR="$PWD"
    bash "$@"
  `, "_", script, ...args], { cwd, encoding: "utf8" });
  const created = run("new");
  assert.equal(created.status, 0, created.stderr);
  const dir = created.stdout.trimEnd();
  writeFileSync(join(cwd, readdirSync(cwd)[0], "prompt.txt"), question);
  const result = run(mode, dir);
  assert.deepEqual(readdirSync(cwd), []);
  return result;
}

for (const [path, target] of [
  ["claude/skills/claude-ask-codex/SKILL.md", "codex"],
  ["codex/skills/codex-ask-claude/SKILL.md", "claude"],
]) {
  test(`the ${target} skill delegates its command and passes the prompt literally`, (t) => {
    const skill = readFileSync(join(repo, path), "utf8");
    assert.ok(skill.includes('bash "$HOME/.config/ai/lib/ask.sh" new'));
    assert.ok(skill.includes(`bash "$HOME/.config/ai/lib/ask.sh" ${target} 'PROMPT_DIR'`));
    assert.doesNotMatch(skill, /--sandbox|--tools|--permission-mode/);
    if (target === "codex") {
      const allowed = JSON.parse(skill.match(/^allowed-tools: (.*)$/m)?.[1] ?? "[]");
      assert.deepEqual(allowed, ['Bash(bash "$HOME/.config/ai/lib/ask.sh" new)', 'Bash(bash "$HOME/.config/ai/lib/ask.sh" codex *)']);
    }
    const result = invoke(t, target);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, question);
    const args = result.stderr.trim().split("\n");
    if (target === "codex") {
      assert.deepEqual(args, ["600", "codex", "exec", "--sandbox", "read-only", "--ephemeral", "--skip-git-repo-check", "-"]);
    } else {
      assert.deepEqual(args.slice(0, 3), ["600", "claude", "-p"]);
      for (const flag of ["--restricted", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"]) assert.ok(args.includes(flag));
      for (const flag of ["--tools", "--allowedTools"]) assert.equal(args[args.indexOf(flag) + 1], "Read,Glob,Grep");
      assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk");
      assert.doesNotMatch(result.stderr, /Bash|--model|--effort|bypass/i);
    }
  });
}

test("a prompt-only call has no tools and preserves timeout status", (t) => {
  const result = invoke(t, "claude-text", 124);
  assert.equal(result.status, 124, result.stderr);
  assert.match(result.stderr, /--tools\n\n/);
  assert.doesNotMatch(result.stderr, /--allowedTools/);
});

test("an unknown target cannot supply command options", (t) => {
  const result = invoke(t, "--help");
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
});
