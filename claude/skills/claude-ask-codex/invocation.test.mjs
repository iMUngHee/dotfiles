import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("ask-codex passes the literal question to read-only Codex", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "ask-codex-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const question = "$(touch marker) `touch backtick` 'quote' \"double\"\nEOF\nPROMPT_DIR\n$HOME\n";
  const skill = await readFile(new URL("SKILL.md", import.meta.url), "utf8");
  const expanded = skill.replaceAll("$ARGUMENTS", () => question);
  const command = expanded.match(/```sh\n([^]*?)\n```/)[1].replaceAll("PROMPT_DIR/prompt.txt", "prompt.txt");
  await writeFile(join(cwd, "prompt.txt"), question);

  // Keep both timeout spellings and the CLI inside Bash, so the test never calls an external service.
  const result = spawnSync("bash", ["-c", `
    codex() { printf '%s\\n' "$@" >&2; cat; }
    timeout() { [[ "$1" == 600 ]] || exit 99; shift; "$@"; }
    gtimeout() { timeout "$@"; }
    ${command}
  `], { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual({ stdin: result.stdout, files: await readdir(cwd) }, { stdin: question, files: ["prompt.txt"] });
  assert.deepEqual(result.stderr.trim().split("\n"),
    ["exec", "--sandbox", "read-only", "--ephemeral", "--skip-git-repo-check", "-"]);
});
