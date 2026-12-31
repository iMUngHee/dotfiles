// An agent copies the commands of design and retro verbatim, so these tests take them out of
// the Markdown, fill in the placeholders and run them in a repository of their own.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { env as processEnv, execPath } from "node:process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ai = dirname(dirname(here));
const design = await readFile(join(here, "SKILL.md"), "utf8");
const resume = await readFile(join(here, "references/resume.md"), "utf8");
const retro = await readFile(join(here, "../retro/SKILL.md"), "utf8");

const fenced = (markdown, language) =>
  [...markdown.matchAll(new RegExp(`^( *)\`\`\`${language}\\n([\\s\\S]*?)\\n\\1\`\`\`$`, "gm"))].map(([, indent, code]) =>
    code.split("\n").map((line) => line.slice(indent.length)).join("\n"));

/** The one bash block, or command line in backticks, that holds every given text. */
function command(markdown, ...texts) {
  const inline = [...markdown.matchAll(/`("\$pm" [^`\n]+)`/g)].map((match) => match[1]);
  const lines = fenced(markdown, "bash").flatMap((block) => [block, ...block.split("\n").filter((line) => line.startsWith('"$pm" '))]);
  const found = [...inline, ...lines].filter((code) => texts.every((text) => code.includes(text)));
  assert.ok(found.length, `no command with ${texts.join(" and ")}`);
  return found.sort((a, b) => a.length - b.length)[0];
}

function fill(code, values) {
  let filled = code;
  for (const [name, value] of Object.entries(values)) filled = filled.replaceAll(name, () => value);
  assert.doesNotMatch(filled, /<[A-Za-z][^<>\n]*>/, "a placeholder the skill does not explain");
  return filled;
}

async function setup(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "design-commands-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const [home, upstream, main] = ["home", "upstream", "main"].map((name) => join(root, name));

  // The deployed folders, with a `pm` that needs no installed packages.
  await mkdir(join(home, ".config/ai/skills/backlog"), { recursive: true });
  await symlink(join(ai, "lib"), join(home, ".config/ai/lib"), "junction");
  await writeFile(
    join(home, ".config/ai/skills/backlog/pm"),
    `#!/usr/bin/env bash\nexec "${execPath}" --no-warnings "${join(ai, "skills/backlog/src/cli.ts")}" "$@"\n`,
    { mode: 0o755 },
  );

  const env = { ...processEnv, HOME: home, XDG_CONFIG_HOME: join(home, ".config"), PM_SESSION_BINDINGS_ROOT: join(root, "bindings") };
  for (const key of execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n")) delete env[key];
  for (const key of ["PM_ROOT", "PM_SESSION_TOOL", "PM_SESSION_ID"]) delete env[key];
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trim();
  const commit = async (cwd, text) => {
    await writeFile(join(cwd, "app.txt"), text);
    git(cwd, "add", "app.txt");
    git(cwd, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", text);
    return git(cwd, "rev-parse", "HEAD");
  };
  const run = (code, cwd = main) => spawnSync("bash", ["-c", `pm="$HOME/.config/ai/skills/backlog/pm"\n${code}`], { cwd, env, encoding: "utf8" });
  const ok = (code, cwd) => {
    const result = run(code, cwd);
    assert.equal(result.status, 0, `${code}\n${result.stdout}${result.stderr}`);
    return result.stdout;
  };

  await mkdir(upstream);
  git(upstream, "init", "-q", "-b", "main");
  await commit(upstream, "one");
  git(root, "clone", "-q", upstream, main);
  return { main, upstream, commit, run, ok };
}

const open = (f, id) => JSON.parse(f.ok(fill(command(design, " ensure "), { "<id>": id, "<base-ref>": "main" })));

/** Renders the plan the skill describes and saves it the way the skill says. */
async function save(f, { id, key, steps = ["first", "second"] }) {
  const worktree = open(f, id);
  const step = design.match(/`(- \[ \] N\. [^`]+)`/);
  assert.ok(step, "the skill does not show the form of a step");
  const frontmatter = fenced(design, "yaml")[0].split("\n").map((line) => {
    const value = {
      id, title: `Plan ${id}`, description: "A plan.", date: "2027-01-02", pm_loop: String(Boolean(key)), base_branch: worktree.base_branch,
      base_commit: worktree.base_commit, branch: worktree.branch, worktree: worktree.worktree,
    }[line.split(":")[0]];
    return value === undefined ? line : `${line.split(":")[0]}: ${value}`;
  }).join("\n");
  const plan = `.agents/plans/2027-01-02-${id}.md`;
  const values = {
    "<id>": id, "<KEY>": key ?? "", "<plan>": plan, "YYYY-MM-DD": "2027-01-02", "<plan title>": `Plan ${id}`,
    "<injected session tool>": "claude", "<exact injected session id>": `session/${id}`,
    "<complete plan>": `${frontmatter}\n# Plan ${id}\n\n## Implementation Steps\n\n${steps
      .map((name, i) => step[1].replace("N", i + 1).replace("<step>", name).replace("<output>", "ok")).join("\n")}\n\n## Post-Implementation Notes\n`,
  };
  f.ok(fill(command(design, "stage-plan"), values));
  const saved = f.ok(fill(command(design, " persist ", key ? "<KEY>" : "--standalone"), values));
  return { plan, values, worktree, saved, read: () => readFile(join(f.main, plan), "utf8") };
}

test("the worktree starts from what the remote has, not from the local branch", async (t) => {
  const f = await setup(t);
  const latest = await f.commit(f.upstream, "two");
  assert.equal(open(f, "from-remote").base_commit, latest);
});

test("a plan of a backlog item is saved, bound, approved and closed", async (t) => {
  const f = await setup(t);
  f.ok('"$pm" task create APP --title App');
  const { plan, values, worktree, saved, read } = await save(f, { id: "linked", key: "APP" });
  assert.match(saved, /^persisted_selected /);
  assert.match(saved, /^session_binding: bound$/m);
  assert.match(await read(), /^status: draft$/m);

  f.ok(fill(command(design, " approve ", "<KEY>"), values));
  assert.match(await read(), /^status: active$/m);
  assert.equal(JSON.parse(f.ok(fill(command(resume, " resolve-session "), values))).execution_root, worktree.execution_root);
  f.ok(fill(command(design, " plan-step check "), { ...values, "<N>": "2" }), worktree.execution_root);
  assert.match(await read(), /^- \[ \] 1\. .*\n- \[x\] 2\. /m);

  const closing = { ...values, "<plan-path>": plan };
  f.ok(fill(command(retro, " complete <KEY> ", "--status done"), closing), worktree.execution_root);
  assert.match(await read(), /^status: done$/m);
  assert.match(f.ok('"$pm" validate'), /0 errors/);
  assert.equal(JSON.parse(f.ok(fill(command(retro, " worktree validate"), closing))).ok, true);
  assert.equal(JSON.parse(f.ok(fill(command(retro, " worktree prune "), closing))).removed, true);
});

test("a cancelled plan ends as dropped and leaves its branch but no worktree", async (t) => {
  assert.match(design, /^\| `취소`.*\(\.\.\/retro\/SKILL\.md\)/m);
  const f = await setup(t);
  f.ok('"$pm" task create APP --title App');
  for (const key of [undefined, "APP"]) {
    const { plan, values, worktree, saved, read } = await save(f, { id: key ? "linked" : "alone", key });
    assert.match(saved, /^session_binding: bound$/m);
    const closing = { ...values, "<plan-path>": plan, "<why abandoned>": "not needed" };
    f.ok(fill(command(retro, key ? " complete <KEY> " : " complete --standalone ", "--status dropped"), closing));
    assert.match(await read(), /^status: dropped$/m);
    assert.equal(JSON.parse(f.ok(fill(command(retro, " worktree prune "), closing))).removed, true);
    f.ok(`git show-ref --verify "refs/heads/${worktree.branch}"`);
  }
  assert.match(f.ok('"$pm" validate'), /0 errors/);
});

test("work done without a plan is recorded as done", async (t) => {
  const f = await setup(t);
  f.ok('"$pm" task create APP --title App\n"$pm" add small "Small fix" --task APP');
  f.ok(fill(command(retro, " close "), { "<KEY>": "APP", "<id>": "small", "<what was done>": "Fixed the typo" }));
  assert.match(f.ok('"$pm" recent'), /Fixed the typo/);
});
