import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// Every session of either tool starts by reading this text, whatever its task.
// Raise a limit only for a line that is worth reading in every session.
const LIMIT = { instructions: 4500, descriptions: 3000 };

const repo = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const files = (...patterns) => patterns.flatMap((pattern) => globSync(pattern, { cwd: repo }));
const text = (path) => readFileSync(join(repo, path), "utf8");
const shared = readFileSync(join(repo, "ai/AGENTS.manifest"), "utf8")
  .split("\n").filter((line) => line.trim() && !line.startsWith("#")).map((line) => join("ai", line.trim()));

const TOOLS = {
  "Claude Code": { instructions: [...shared, ...files("claude/CLAUDE.md", "claude/rules/*.md")], skills: "claude" },
  "Codex": { instructions: [...shared, "codex/DEVGUARD.md"], skills: "codex" },
};

test("AGENTS.md stays short and every check it names exists", () => {
  const source = text("AGENTS.md");
  assert.ok(source.split("\n").length <= 60, "it is read by every session in this repository");
  const checks = [...source.matchAll(/\[check: ([^\]]+)\]/g)].map((match) => match[1]);
  assert.ok(checks.length > 3);
  assert.deepEqual(checks.filter((path) => !existsSync(join(repo, path))), []);
});

for (const [tool, { instructions, skills }] of Object.entries(TOOLS)) {
  test(`${tool} reads at most ${LIMIT.instructions} characters of instructions`, () => {
    assert.ok(instructions.length > 3);
    const sizes = instructions.map((path) => [path, [...text(path)].length]);
    const total = sizes.reduce((sum, [, size]) => sum + size, 0);
    assert.ok(total <= LIMIT.instructions, `${total} characters: ${sizes.map((entry) => entry.join(" ")).join(", ")}`);
  });

  test(`${tool} lists its skills in at most ${LIMIT.descriptions} characters`, () => {
    const sizes = files("ai/skills/*/SKILL.md", `${skills}/skills/*/SKILL.md`)
      .filter((path) => !path.startsWith("ai/skills/private/"))
      .filter((path) => !/^disable-model-invocation: true$/m.test(text(path)))
      .map((path) => [path, [...text(path).match(/^description: (.*)$/m)[1]].length]);
    assert.ok(sizes.length > 3);
    const total = sizes.reduce((sum, [, size]) => sum + size, 0);
    assert.ok(total <= LIMIT.descriptions, `${total} characters: ${sizes.map((entry) => entry.join(" ")).join(", ")}`);
  });
}
