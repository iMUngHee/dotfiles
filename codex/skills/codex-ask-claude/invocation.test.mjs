import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("ask-claude requests only file readers and denies permission prompts", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "ask-claude-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const packet = "literal `pwd` $(pwd)\nCLAUDE_PACKET\n";
  await writeFile(join(cwd, "prompt.txt"), packet);
  const skill = await readFile(new URL("SKILL.md", import.meta.url), "utf8");
  const command = skill.match(/```sh\n([^]*?)\n```/)[1].replace("PROMPT_DIR/prompt.txt", "prompt.txt");
  const result = spawnSync("bash", ["-c", `
    timeout() { printf '%s\\n' "$@" >&2; cat; }
    gtimeout() { timeout "$@"; }
    ${command}
  `], { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const args = result.stderr.trim().split("\n");
  assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk");
  assert.equal(args[args.indexOf("--tools") + 1], "Read,Glob,Grep");
  assert.equal(args[args.indexOf("--allowedTools") + 1], "Read,Glob,Grep");
  assert.ok(args.includes("--strict-mcp-config") && args.includes("--restricted"));
  assert.deepEqual(args.slice(0, 3), ["600", "claude", "-p"]);
  assert.doesNotMatch(result.stderr, /Bash|--model|--effort/);
  assert.equal(result.stdout, packet);
});
