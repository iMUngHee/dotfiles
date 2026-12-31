import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, delimiter } from "node:path";
import test, { after, describe } from "node:test";

const repo = join(import.meta.dirname, "../..");
const isWindows = process.platform === "win32";
const HOOK = { claude: "stop-handler.sh", codex: "stop-gate.sh" };
// The hooks' /tmp. Git Bash mounts it on the user's temp directory, while a
// native Windows Node reads "/tmp" as C:\tmp.
const hookTmp = isWindows
  ? spawnSync("bash", ["-c", "cygpath -m /tmp"], { encoding: "utf8" }).stdout.trim()
  : "/tmp";

// Fixture homes, and the session ids their hooks name files in /tmp after.
const homes = [];
const sessions = new Set();
const sessionFiles = (id) => readdirSync(hookTmp).filter((name) => name.endsWith(id));
after(() => {
  for (const home of homes) rmSync(home, { recursive: true, force: true });
  for (const id of sessions) for (const name of sessionFiles(id)) rmSync(join(hookTmp, name), { force: true });
});

// A home whose ~/.config is a repository with the tool's real hooks and two
// skills. Each skill has a test that passes while its SKILL.md says "good" and
// logs that it ran.
function fixture(tool) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "stop-hook-")));
  homes.push(home);
  const root = join(home, ".config");
  const hookDir = join(root, tool, "hooks");
  const bin = join(home, "bin");
  const log = join(home, "suites.log");
  const executable = (path, text) => { writeFileSync(path, text); chmodSync(path, 0o755); };
  for (const dir of [join(hookDir, "lib"), join(root, "ai", "lib"), bin]) mkdirSync(dir, { recursive: true });
  copyFileSync(join(repo, tool, "hooks", "post-edit-pipeline.sh"), join(hookDir, "post-edit-pipeline.sh"));
  // A formatter gets 5 seconds so that nobody waits for it. A slow test machine needs longer just to start one.
  const hook = readFileSync(join(repo, tool, "hooks", HOOK[tool]), "utf8");
  assert.match(hook, /portable_timeout 5 bash/);
  executable(join(hookDir, HOOK[tool]), hook.replace("portable_timeout 5 bash", "portable_timeout 60 bash"));
  copyFileSync(join(repo, tool, "hooks", "lib", "detect-project.sh"), join(hookDir, "lib", "detect-project.sh"));
  copyFileSync(join(repo, "ai", "lib", "repo-suites.sh"), join(root, "ai", "lib", "repo-suites.sh"));
  executable(join(hookDir, "notify.sh"), "#!/bin/bash\nexit 0\n");
  for (const name of ["one", "two"]) {
    const dir = join(root, "ai", "skills", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "good\n");
    writeFileSync(join(dir, "skill.test.mjs"), `import assert from "node:assert";
import { appendFileSync, readFileSync } from "node:fs";
import test from "node:test";
appendFileSync(process.env.SUITE_LOG, "${name}\\n");
if (process.env.SUITE_HANG) await new Promise((resolve) => setTimeout(resolve, 60_000));
test("${name} says good", () => assert.equal(readFileSync(new URL("SKILL.md", import.meta.url), "utf8"), "good\\n"));
`);
  }
  const env = { ...process.env, HOME: home, PATH: bin + delimiter + process.env.PATH, SUITE_LOG: log };
  // Do not inherit Git's hook/rebase repository selection into the fixture.
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) delete env[key];
  const git = (...args) => {
    const r = spawnSync("git", args, { cwd: root, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "fixture@example.com");
  git("config", "user.name", "Fixture");
  git("add", "-A");
  git("commit", "-qm", "base");
  const skill = (name, checkout = root) => join(checkout, "ai", "skills", name, "SKILL.md");
  const session = (label) => {
    const id = `${label}-${tool}-${home.split(/[\\/]/).at(-1)}`;
    sessions.add(id);
    return {
      id,
      stop: (extra = {}) => spawnSync("bash", [join(hookDir, HOOK[tool])], {
        cwd: root, env: { ...env, ...extra }, encoding: "utf8", input: JSON.stringify({ session_id: id, cwd: root }),
      }),
      // Reports an edit through the real post-edit hook inside its debounce
      // window, so the hook records the file and leaves the formatting to Stop.
      edited: (file, text) => {
        if (text !== undefined) writeFileSync(file, text);
        writeFileSync(join(hookTmp, `${tool}-pipeline-last-${id}`), `${Math.floor(Date.now() / 1000)}\n`);
        const r = spawnSync("bash", [join(hookDir, "post-edit-pipeline.sh")], {
          cwd: root, env, encoding: "utf8",
          input: JSON.stringify({ session_id: id, tool_name: "Edit", tool_input: { file_path: file } }),
        });
        assert.equal(r.status, 0, r.stderr);
      },
    };
  };
  const suitesRun = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
  return { home, root, bin, git, skill, executable, session, suitesRun, hook: join(hookDir, HOOK[tool]) };
}

const messageOf = (result) => (result.stdout === "" ? "" : JSON.parse(result.stdout).systemMessage);

for (const tool of ["codex", "claude"]) {
  describe(`${tool} Stop`, () => {
    test("runs no suite for a change this session did not make", () => {
      const f = fixture(tool);
      writeFileSync(f.skill("one"), "bad\n");
      const r = f.session("a").stop();
      assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
      assert.deepEqual(f.suitesRun(), []);
    });

    test("blocks with the failing test of a file this session edited, and only that", () => {
      const f = fixture(tool);
      writeFileSync(f.skill("two"), "bad\n");
      const a = f.session("a");
      a.edited(f.skill("one"), "bad\n");
      const r = a.stop();
      assert.equal(r.status, 2, r.stdout + r.stderr);
      // A blocking Stop hook reaches the model through stderr alone.
      assert.equal(r.stdout, "");
      assert.match(r.stderr, /attempt 1\/2/);
      assert.doesNotMatch(r.stderr, /SHARED/);
      assert.match(r.stderr, /one says good/);
      assert.deepEqual(f.suitesRun(), ["one"]);
    });

    test("reports shared coverage without blaming another edit or clearing a failure", () => {
      const f = fixture(tool);
      const a = f.session("a");
      const notes = join(dirname(f.skill("one")), "notes.md");
      a.edited(notes, "new\n");
      writeFileSync(f.skill("one"), "bad\n");
      const result = a.stop();
      assert.equal(result.status, 2);
      assert.match(result.stderr, /SHARED .*one\/skill\.test\.mjs/);
      assert.match(result.stderr, /cause unknown/i);
      assert.match(result.stderr, /one says good/);
      writeFileSync(f.skill("one"), "good\n");
      assert.equal(a.stop().status, 0);
    });

    test("counts only the lines sent to the model at the Stop limit", () => {
      const f = fixture(tool);
      const a = f.session("a");
      a.edited(f.skill("one"), "bad\n");
      for (const n of [120, 121]) {
        writeFileSync(join(f.root, "ai/lib/repo-suites.sh"),
          "echo PASSED other\nawk 'BEGIN {for(i=1;i<=" + n + ";i++) print i}'\nexit 1\n");
        const result = a.stop();
        assert.equal(result.status, 2);
        assert.match(result.stderr, /^120$/m);
        assert.doesNotMatch(result.stderr, /^121$|PASSED/m);
        if (n === 120) assert.doesNotMatch(result.stderr, /TRUNCATED/);
        else assert.match(result.stderr, /TRUNCATED.*120 of 121 lines/);
      }
    });

    test("tests an edited file until it passes, then forgets it", () => {
      const f = fixture(tool);
      const a = f.session("a");
      a.edited(f.skill("one"), "bad\n");
      assert.equal(a.stop().status, 2);
      // Nothing reports the file again, and it still differs from HEAD.
      writeFileSync(f.skill("one"), "still bad\n");
      assert.equal(a.stop().status, 2);
      const notes = join(dirname(f.skill("one")), "notes.md");
      writeFileSync(f.skill("one"), "good\n");
      a.edited(notes, "new\n");
      assert.equal(a.stop().status, 0);
      assert.deepEqual(f.suitesRun(), ["one", "one", "one"]);
      assert.equal(a.stop().status, 0);
      assert.deepEqual(f.suitesRun(), ["one", "one", "one"], "nothing new to test");
      assert.deepEqual(sessionFiles(a.id), [`${tool}-pipeline-last-${a.id}`]);
    });

    test("tests a session's own edit although another session passed", () => {
      const f = fixture(tool);
      const [a, b] = [f.session("a"), f.session("b")];
      const notes = join(dirname(f.skill("one")), "notes.md");
      a.edited(notes, "new\n");
      assert.equal(a.stop().status, 0);
      b.edited(notes, "new\n");
      assert.equal(b.stop().status, 0);
      assert.deepEqual(f.suitesRun(), ["one", "one"]);
    });

    test("tests a file edited in a linked worktree on that worktree", () => {
      const f = fixture(tool);
      const linked = join(f.home, "linked");
      f.git("worktree", "add", "-q", linked);
      const a = f.session("a");
      a.edited(f.skill("one", linked), "bad\n");
      const r = a.stop();
      assert.equal(r.status, 2, r.stdout + r.stderr);
      assert.match(r.stderr, /one says good/);
    });

    test("lets the third failure stop, says so, and tests again next time", () => {
      const f = fixture(tool);
      const a = f.session("a");
      a.edited(f.skill("one"), "bad\n");
      assert.match(a.stop().stderr, /attempt 1\/2/);
      assert.match(a.stop().stderr, /attempt 2\/2/);
      const third = a.stop();
      assert.equal(third.status, 0, third.stderr);
      assert.match(messageOf(third), /still fail[^\n]*\nFAILED .*one\/skill\.test\.mjs/);
      assert.match(a.stop().stderr, /attempt 1\/2/);
    });

    test("names a suite whose runner is missing", () => {
      const f = fixture(tool);
      const noNode = join(f.home, "no-node.sh");
      writeFileSync(noNode, 'command() { [ "$1 $2" = "-v node" ] && return 1; builtin command "$@"; }\n');
      const a = f.session("a");
      a.edited(f.skill("one"), "bad\n");
      const r = a.stop({ BASH_ENV: noNode });
      assert.equal(r.status, 0, r.stderr);
      assert.match(messageOf(r), /SKIPPED ai\/skills\/one\/skill\.test\.mjs: node is not on PATH/);
    });

    test("blocks when the suites do not finish in time", () => {
      const f = fixture(tool);
      writeFileSync(f.hook, readFileSync(f.hook, "utf8").replace("SUITE_TIMEOUT=300", "SUITE_TIMEOUT=2"));
      const a = f.session("a");
      a.edited(f.skill("one"), "changed\n");
      const scratch = join(f.home, "scratch");
      mkdirSync(scratch);
      const r = a.stop({ SUITE_HANG: "1", TMPDIR: scratch });
      assert.equal(r.status, 2, r.stdout + r.stderr);
      assert.match(r.stderr, /did not finish within 2s/);
      assert.deepEqual(readdirSync(scratch).filter((name) => name.startsWith("repo-suites")), []);
    });

    // Real gofmt, real checksum: the count comes from comparing the two.
    const gofmt = spawnSync("bash", ["-c", "command -v gofmt"], { encoding: "utf8" }).stdout.trim();
    test("formats a tracked file and says so", { skip: !gofmt && "no gofmt on PATH" }, () => {
      const f = fixture(tool);
      const file = join(f.root, "main.go");
      writeFileSync(file, "package main\n");
      f.git("add", "main.go"); f.git("commit", "-qm", "go");
      const a = f.session("a");
      a.edited(file, "package main\nfunc main(){}\n");
      const r = a.stop();
      assert.equal(r.status, 0, r.stderr);
      assert.equal(readFileSync(file, "utf8"), "package main\n\nfunc main() {}\n");
      assert.match(messageOf(r), /formatted 1 file/);
    });

    // The working tree also holds other sessions' and the user's edits.
    test("formats only tracked files this session edited since its last Stop", () => {
      const f = fixture(tool);
      f.executable(join(f.bin, "stylua"), '#!/bin/bash\nprintf formatted > "$1"\n');
      const [mine, theirs, untracked] = ["한글.lua", "theirs.lua", "untracked.lua"].map((name) => join(f.root, name));
      for (const file of [mine, theirs]) writeFileSync(file, "before\n");
      f.git("add", "-A"); f.git("commit", "-qm", "lua");
      writeFileSync(theirs, "after\n");
      const a = f.session("a");
      a.edited(untracked, "scratch\n");
      writeFileSync(mine, "after\n");
      a.edited("한글.lua");
      a.edited(f.skill("one"), "bad\n");
      assert.equal(a.stop().status, 2);
      assert.equal(readFileSync(mine, "utf8"), "formatted", "a relative path from the edit tool is matched");
      assert.equal(readFileSync(theirs, "utf8"), "after\n");
      assert.equal(readFileSync(untracked, "utf8"), "scratch\n");

      writeFileSync(mine, "changed by another session\n");
      assert.equal(a.stop().status, 2, "the suite is still retried");
      assert.equal(readFileSync(mine, "utf8"), "changed by another session\n", "an earlier edit grants nothing later");
    });

    // Compiling, vetting and type checking belong to each project and its CI.
    // The fixture has everything a checker would look for.
    test("runs no type checker", { skip: isWindows && "checker shims are bash scripts" }, () => {
      const f = fixture(tool);
      const log = join(f.home, "checkers");
      for (const name of ["npx", "go"]) {
        f.executable(join(f.bin, name), `#!/bin/bash\ncase "$1" in tsc|vet) echo "${name} $1" >> "$STOP_CHECKERS"; exit 1 ;; esac\nexit 0\n`);
      }
      mkdirSync(join(f.root, "node_modules", ".bin"), { recursive: true });
      for (const [name, text] of [["tsconfig.json", "{}\n"], ["go.mod", "module fixture\n"], ["node_modules/.bin/tsc", ""]]) writeFileSync(join(f.root, name), text);
      const files = ["a.ts", "b.tsx", "main.go"].map((name) => join(f.root, name));
      for (const file of files) writeFileSync(file, "before\n");
      f.git("add", "."); f.git("commit", "-qm", "sources");
      const a = f.session("a");
      for (const file of files) a.edited(file, "after\n");
      const r = a.stop({ STOP_CHECKERS: log });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.equal(existsSync(log), false, existsSync(log) ? readFileSync(log, "utf8") : "");
    });
  });
}

test("Stop hook registrations outlive the suite budget", () => {
  const template = readFileSync(join(repo, "codex", "config.toml.template"), "utf8");
  const codex = template.split("[[hooks.Stop.hooks]]")[1].split("[[hooks.PermissionRequest]]")[0];
  const settings = JSON.parse(readFileSync(join(repo, "claude", "settings.json"), "utf8"));
  const claude = settings.hooks.Stop.flatMap((group) => group.hooks).find((hook) => hook.command.endsWith(HOOK.claude));
  // Both products specify command-hook timeout in seconds, not milliseconds.
  for (const [tool, seconds] of [["codex", Number(codex.match(/timeout = (\d+)/)[1])], ["claude", claude.timeout]]) {
    const source = readFileSync(join(repo, tool, "hooks", HOOK[tool]), "utf8");
    const budget = Number(source.match(/SUITE_TIMEOUT=(\d+)/)[1]);
    assert.ok(seconds >= budget + 10, `${tool} registration must allow the bounded suites to finish`);
    assert.ok(seconds <= budget + 60, `${tool} registration must remain bounded, not hours long`);
  }
});
