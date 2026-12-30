import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../harness-stats.mjs", import.meta.url));
const day = ["2026-01-02", "2026-01-03"];
const timestamp = "2026-01-01T15:00:00Z";
const user = (content) => ({ timestamp, type: "user", message: { content } });
const reply = (text, stop_reason = "end_turn") => ({
  timestamp, type: "assistant", message: { stop_reason, content: [{ type: "text", text }] },
});
const message = (role, text, phase) => ({
  timestamp, type: "response_item", payload: {
    type: "message", role, phase, content: [{ type: role === "user" ? "input_text" : "output_text", text }],
  },
});
const prompt = message("user", "private prompt");
const final = message("assistant", "Done.", "final_answer");

function fixture(t, claude, codex) {
  const home = mkdtempSync(join(tmpdir(), "stats-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  for (const [path, rows] of [[".claude/projects/sample", claude], [".codex/sessions/2026/01/01", codex]]) {
    if (!rows) continue;
    mkdirSync(join(home, path), { recursive: true });
    writeFileSync(join(home, path, "sample.jsonl"), rows.map(row =>
      typeof row === "string" ? row : JSON.stringify(row)).join("\n"));
  }
  const env = { ...process.env, HOME: home, USERPROFILE: home, TZ: "America/New_York" };
  for (const key of execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n")) delete env[key];
  const git = (...args) => execFileSync("git", args, { cwd: home, env });
  git("init", "-q");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "test@example.com");
  const local = join(home, "ai/scripts/harness-stats.mjs");
  for (const dir of ["ai/scripts", "claude/skills", "codex/skills", "ai/skills/browser", "ai/skills/design", "ai/skills/retro"]) {
    mkdirSync(join(home, dir), { recursive: true });
  }
  copyFileSync(script, local);
  writeFileSync(join(home, "ai/scripts/vendor.manifest"), "example skill local main skills/example -\n");
  for (const name of ["browser", "design", "retro"]) {
    writeFileSync(join(home, "ai/skills", name, "SKILL.md"), "---\nname: " + name + "\n---\n");
  }
  function commit(subject, text) {
    env.GIT_AUTHOR_DATE = env.GIT_COMMITTER_DATE = timestamp;
    writeFileSync(join(home, "sample file"), text);
    git("add", "--", "sample file");
    git("commit", "-qm", subject);
  }
  commit("chore: seed", "old\n");
  const run = (...args) => spawnSync(process.execPath, [local, ...args], { encoding: "utf8", env });
  return Object.assign(run, { commit });
}

test("count one final per human turn, including permission overlap and explicit skill use", t => {
  const call = { timestamp, type: "assistant", uuid: "call", message: {
    content: [{ type: "tool_use", name: "Skill", input: { skill: "design" } }],
  }};
  const run = fixture(t, [
    user("private prompt"), call, call, reply("Ready?", "tool_use"),
    user([{ type: "tool_result", content: "yes" }]), reply("Push?"),
    user("yes"), reply("Push?"), user("push it"), reply("Push?"),
    user("status"), reply("Done."), user("<command-name>/retro</command-name>"), reply("Done."),
    { ...user("peer"), isMeta: true, origin: { kind: "peer" } }, reply("More?"),
    user("<task-notification>"), reply("Ready?"), { ...user("text"), isSidechain: true }, reply("Ready?"),
  ], [
    prompt, message("assistant", "Ready?", "commentary"),
    { timestamp, type: "response_item", payload: { type: "custom_tool_call", name: "exec",
      input: "cat ~/.agents/skills/retro/SKILL.md; cat ai/skills/browser/SKILL.md" } }, final,
    { timestamp, type: "event_msg", payload: { type: "task_complete", last_agent_message: "Done." } },
    message("user", "pager: new mail"), final, message("user", "# AGENTS.md instructions"), final,
    prompt, message("assistant", "Continue？", "final_answer"),
  ]);
  const result = run(...day);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, run(...day).stdout);
  assert.doesNotMatch(result.stdout, /private prompt|Ready|sample/);
  const [stats] = JSON.parse(result.stdout);
  assert.equal(stats.claude.turns, 5);
  assert.equal(stats.codex.turns, 2);
  assert.equal(stats.total.questions, 4);
  assert.equal(stats.total.questionPct, 57.14);
  assert.equal(stats.total.permissionCandidates, 2);
  assert.equal(stats.total.shortApprovals, 1);
  assert.deepEqual(stats.skills.retro, { claude: 1, codex: 1 });
  assert.equal(stats.skills.design.claude, 1);
  assert.equal(stats.skills.browser.codex, 0);
  assert.equal(stats.skills.example.claude, 0);
});

test("KST half-open intervals use finish time, ignore unattended runs and preserve context across a split", t => {
  const split = "2026-01-02T12:00:00";
  const run = fixture(t, [
    { ...user("push"), timestamp: "2026-01-01T14:59:59Z" }, reply("Push?"),
    user("yes"), { ...reply("Push?"), timestamp: "2026-01-02T03:00:00Z" },
    user("other"), { ...reply("later"), timestamp: "2026-01-02T15:00:00Z" },
    { ...user("automated"), entrypoint: "sdk-cli" }, { ...reply("Yes?"), entrypoint: "sdk-cli" },
  ], [prompt, final, { type: "session_meta", payload: { source: "exec" } }, prompt, final]);
  const [before, after] = JSON.parse(run(day[0], split, day[1]).stdout);
  assert.equal(before.total.turns, 2);
  assert.equal(after.total.turns, 1);
  assert.equal(after.claude.permissionCandidates, 1);
  assert.equal(after.codex.questionPct, null);
});

test("missing, empty, unsupported or unreadable input and invalid periods cannot report zero", t => {
  for (const rows of [undefined, [], ["broken"], [{ timestamp, type: "unknown" }]]) {
    for (const run of [fixture(t, rows, [prompt, final]), fixture(t, [user("hi"), reply("ok")], rows)]) {
      const result = run(...day);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /cannot read usable interactive messages/);
      assert.equal(result.stdout, "");
      assert.doesNotMatch(result.stderr, /private prompt|sample|broken/);
    }
  }
  const run = fixture(t, [user("hi"), reply("ok")], [prompt, final]);
  for (const invalid of [[...day].reverse(), ["2026-02-30", "2026-03-04"], ["2025-12-01", "2025-12-02"]]) {
    assert.notEqual(run(...invalid).status, 0);
  }
});

test("a fix must replace a feature line, not just touch its file", t => {
  const run = fixture(t, [user("hi"), reply("ok")], [prompt, final]);
  run.commit("feat(ui): add labels", "old\none\ntwo\n");
  run.commit("fix: edit unrelated line", "changed\none\ntwo\n");
  run.commit("fix: insert only", "changed\none\ntwo\nthree\n");
  run.commit("fix(ui): update both labels", "changed\nnew\nthree\n");
  assert.deepEqual(JSON.parse(run(...day).stdout)[0].work,
    { features: 1, fixes: 3, fixesTouchingFeatureLines: 1 });
});

test("a Korean suffix alone does not request a merge", t => {
  const run = fixture(t, [user("나머지 확인"), reply("병합할까요?")], [prompt, final]);
  assert.equal(JSON.parse(run(...day).stdout)[0].total.permissionCandidates, 0);
});
