import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after, describe } from "node:test";

// Every scratch home this file creates, removed once all tests have run.
const tempDirs = [];
const tempDir = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const repo = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const isWindows = process.platform === "win32";
// The hooks' /tmp. Git Bash mounts it on the user's temp directory, while a
// native Windows Node reads "/tmp" as C:\tmp.
const hookTmp = isWindows
  ? spawnSync("bash", ["-c", "cygpath -m /tmp"], { encoding: "utf8" }).stdout.trim()
  : "/tmp";

// onlyFile: a repo-relative path to create as the only change, instead of the
// default tracked .md edit plus an untracked ai/lib test.
function fixture(tool, onlyFile = null) {
  const home = tempDir("stop-hook-");
  // The hooks keep their retry counter and checker output at fixed /tmp paths
  // keyed by session id (stop-handler.sh:26/94, stop-gate.sh:18-19), outside
  // tmpdir(), so the run's session id is registered for removal as well.
  const sid = `stop-${tool}-${home.split(/[\\/]/).at(-1)}`;
  for (const kind of ["final-gate-", "final-gate-output-", "edited-files-", "pipeline-last-"]) tempDirs.push(join(hookTmp, `${tool}-${kind}${sid}`));
  const root = join(home, ".config");
  const hookName = tool === "codex" ? "stop-gate.sh" : "stop-handler.sh";
  const hookDir = join(root, tool, "hooks");
  const bin = join(home, "bin");
  for (const dir of [join(hookDir, "lib"), bin, join(root, "ai", "lib"), join(root, "ai", "skills", "config-audit", "scripts")]) mkdirSync(dir, { recursive: true });
  copyFileSync(join(repo, tool, "hooks", hookName), join(hookDir, hookName));
  copyFileSync(join(repo, tool, "hooks", "lib", "detect-project.sh"), join(hookDir, "lib", "detect-project.sh"));
  copyFileSync(join(repo, tool, "hooks", "post-edit-pipeline.sh"), join(hookDir, "post-edit-pipeline.sh"));
  const putExecutable = (path, text) => { writeFileSync(path, text); chmodSync(path, 0o755); };
  putExecutable(join(hookDir, "notify.sh"), "#!/bin/bash\nexit 0\n");
  putExecutable(join(bin, "node"), '#!/bin/bash\necho "$*" >> "$STOP_AUDIT_CALLS"\ncase "$*" in *session-routing*) sleep 1 ;; esac\nexit "${STOP_AUDIT_EXIT:-0}"\n');
  // A changed .md also selects the config-audit Go suite (frontmatter parse).
  putExecutable(join(bin, "go"), '#!/bin/bash\necho "go $*" >> "$STOP_AUDIT_CALLS"\nexit "${STOP_AUDIT_EXIT:-0}"\n');
  // Budget recorders for both portable_timeout branches: GNU `timeout -k N secs
  // cmd...` (Windows, perl-less hosts) and the perl supervisor `perl -e SCRIPT
  // secs cmd...` (Unix). Each records secs and runs the command unbounded.
  putExecutable(join(bin, "timeout"), '#!/bin/bash\n[ "$1" = -k ] && shift 2\necho "$1" >> "$STOP_AUDIT_BUDGETS"\nshift\n"$@"\n');
  putExecutable(join(bin, "perl"), '#!/bin/bash\n[ "$1" = -e ] || { echo "perl shim: unexpected $*" >&2; exit 99; }\nshift 2\necho "$1" >> "$STOP_AUDIT_BUDGETS"\nshift\n"$@"\n');
  const env = { ...process.env, HOME: home, PATH: bin + delimiter + process.env.PATH,
    STOP_AUDIT_CALLS: join(home, "calls"), STOP_AUDIT_BUDGETS: join(home, "budgets") };
  // Do not inherit Git's hook/rebase repository selection into the fixture.
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) delete env[key];
  const git = (...args) => {
    const r = spawnSync("git", args, { cwd: root, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  git("init", "-q");
  git("config", "user.email", "fixture@example.com");
  git("config", "user.name", "Fixture");
  writeFileSync(join(root, "ai", "rule.md"), "before\n");
  git("add", "ai/rule.md"); git("commit", "-qm", "fixture");
  if (onlyFile) {
    mkdirSync(dirname(join(root, onlyFile)), { recursive: true });
    writeFileSync(join(root, onlyFile), "fixture\n");
  } else {
    writeFileSync(join(root, "ai", "rule.md"), "after\n");
    writeFileSync(join(root, "ai", "lib", "untracked.test.mjs"), "fixture\n");
  }
  const run = (extra = {}) => spawnSync("bash", [join(hookDir, hookName)], {
    cwd: root, env: { ...env, ...extra }, encoding: "utf8",
    input: JSON.stringify({ session_id: sid, cwd: root }),
  });
  // Reports an edit through the real post-edit hook inside its debounce window,
  // so the hook records the file and leaves the formatting to Stop.
  const edited = (file) => {
    writeFileSync(join(hookTmp, `${tool}-pipeline-last-${sid}`), `${Math.floor(Date.now() / 1000)}\n`);
    const r = spawnSync("bash", [join(hookDir, "post-edit-pipeline.sh")], {
      cwd: root, env, encoding: "utf8",
      input: JSON.stringify({ session_id: sid, tool_name: "Edit", tool_input: { file_path: file } }),
    });
    assert.equal(r.status, 0, r.stderr);
  };
  return { home, root, hook: join(hookDir, hookName), run, env, edited };
}

for (const tool of ["codex", "claude"]) {
  test(`${tool} Stop selects the project-bootstrap tests for an asset-only edit`, () => {
    const f = fixture(tool, "ai/skills/project-bootstrap/assets/check.sh");
    const r = f.run();
    assert.equal(r.status, 0, r.stderr);
    const calls = readFileSync(join(f.home, "calls"), "utf8").trim().split(/\r?\n/);
    assert.deepEqual(calls.filter((call) => call.includes("project-bootstrap")), ["--test ai/lib/project-bootstrap*.test.mjs"]);
  });

  test(`${tool} Stop selects the korean-wording tests for a change under that skill`, () => {
    const f = fixture(tool, "ai/skills/korean-wording/wordlist.tsv");
    const r = f.run();
    assert.equal(r.status, 0, r.stderr);
    const calls = readFileSync(join(f.home, "calls"), "utf8").trim().split(/\r?\n/);
    assert.deepEqual(calls.filter((call) => call.includes("korean-wording")), ["--test ai/skills/korean-wording/check.test.mjs"]);
  });

  test(`${tool} Stop selects the config-audit tests for a change under claude/mods`, () => {
    const f = fixture(tool, "claude/mods/demo/hooks/panel.tsx");
    const r = f.run();
    assert.equal(r.status, 0, r.stderr);
    const calls = readFileSync(join(f.home, "calls"), "utf8").trim().split(/\r?\n/);
    assert.ok(calls.includes("go test -count=1 ./..."), calls.join("\n"));
  });

  test(`${tool} Stop runs contract and untracked tests with a shared suite budget`, () => {
    const f = fixture(tool);
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const calls = readFileSync(f.env.STOP_AUDIT_CALLS, "utf8").trim().split(/\r?\n/);
    assert.equal(calls.length, 3, "tracked instructions, an untracked ai/lib test and a changed .md each trigger a suite");
    assert.match(calls[0], /session-routing-consumers/);
    assert.match(calls[1], /untracked.test.mjs/);
    assert.equal(calls[2], "go test -count=1 ./...");
    const budgets = readFileSync(f.env.STOP_AUDIT_BUDGETS, "utf8").trim().split(/\r?\n/).map(Number);
    assert.ok(budgets.every((n) => n > 0 && n <= 300));
    assert.ok(budgets[1] < budgets[0], "later suites consume the remaining budget");
  });

  test(`${tool} Stop blocks a failing suite`, () => {
    const f = fixture(tool);
    const r = f.run({ STOP_AUDIT_EXIT: "17" });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    // A blocking Stop hook reaches the model through stderr alone; on stdout
    // the reason was dropped and the session saw only "No stderr output".
    assert.match(r.stderr, /contract tests failed/);
  });

  test(`${tool} Stop leaves untracked formatter-supported files untouched`, () => {
    const f = fixture(tool);
    const scratch = join(f.root, "scratch.json");
    writeFileSync(scratch, '{ "user": "scratch" }\n');
    mkdirSync(join(f.root, "node_modules", ".bin"), { recursive: true });
    writeFileSync(join(f.root, "node_modules", ".bin", "prettier"), "fixture\n");
    const npx = join(f.home, "bin", "npx");
    writeFileSync(npx, '#!/bin/bash\nprintf formatted > "$3"\n');
    chmodSync(npx, 0o755);
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(readFileSync(scratch, "utf8"), '{ "user": "scratch" }\n');
  });

  test(`${tool} Stop blocks when earlier suites exhaust the shared budget`, () => {
    const f = fixture(tool);
    writeFileSync(f.hook, readFileSync(f.hook, "utf8").replace("SUITE_TIMEOUT=300", "SUITE_TIMEOUT=1"));
    const r = f.run();
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /suite budget exhausted/);
  });

  // The format stage counted changes with BSD `md5 -q`, which Linux lacks, so
  // the count stayed 0 and the notice never showed. Real gofmt, real checksum.
  const gofmt = spawnSync("bash", ["-c", "command -v gofmt"], { encoding: "utf8" }).stdout.trim();
  test(`${tool} Stop formats a tracked file and says so`, { skip: !gofmt && "no gofmt on PATH" }, () => {
    const f = fixture(tool);
    const file = join(f.root, "main.go");
    const gitEnv = f["env"];
    writeFileSync(file, "package main\n");
    for (const args of [["add", "main.go"], ["commit", "-qm", "go"]]) {
      const g = spawnSync("git", args, { cwd: f.root, env: gitEnv, encoding: "utf8" });
      assert.equal(g.status, 0, g.stderr);
    }
    writeFileSync(file, "package main\nfunc main(){}\n");
    f.edited(file);
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(readFileSync(file, "utf8"), "package main\n\nfunc main() {}\n");
    assert.match(r.stdout + r.stderr, /formatted 1 file/);
  });

  // The working tree also holds other sessions' and the user's uncommitted
  // edits; a session that did not touch a file must not rewrite it.
  test(`${tool} Stop formats only files this session edited since its last Stop`, () => {
    const f = fixture(tool);
    const git = (...args) => assert.equal(spawnSync("git", args, { cwd: f.root, env: f.env, encoding: "utf8" }).status, 0);
    const [mine, theirs] = ["mine.lua", "theirs.lua"].map((name) => join(f.root, name));
    for (const file of [mine, theirs]) writeFileSync(file, "before\n");
    git("add", "mine.lua", "theirs.lua"); git("commit", "-qm", "lua");
    const stylua = join(f.home, "bin", "stylua");
    writeFileSync(stylua, '#!/bin/bash\nprintf formatted > "$1"\n');
    chmodSync(stylua, 0o755);
    for (const file of [mine, theirs]) writeFileSync(file, "after\n");

    assert.equal(f.run().status, 0);
    assert.equal(readFileSync(mine, "utf8"), "after\n", "a session with no edits formats nothing");

    f.edited("mine.lua");
    assert.equal(f.run().status, 0);
    assert.equal(readFileSync(mine, "utf8"), "formatted", "a relative path from the edit tool is matched");
    assert.equal(readFileSync(theirs, "utf8"), "after\n");

    writeFileSync(mine, "changed by another session\n");
    assert.equal(f.run().status, 0);
    assert.equal(readFileSync(mine, "utf8"), "changed by another session\n", "an earlier edit grants nothing later");
  });
}

// The changed set is the whole working tree, so another session's unchanged
// uncommitted edits would select the same suites on every Stop (ai/lib alone
// is ~80s); a tree state that passed is not run again until it changes.
for (const tool of ["codex", "claude"]) {
test(`${tool} Stop skips suites for a tree state that already passed`, () => {
  const f = fixture(tool);
  const calls = () => readFileSync(f.env.STOP_AUDIT_CALLS, "utf8").trim().split(/\r?\n/).length;
  assert.equal(f.run().status, 0);
  const first = calls();
  const again = f.run();
  assert.equal(again.status, 0, again.stderr);
  assert.equal(calls(), first, "an unchanged tree runs no suite");
  assert.match(again.stdout, /already passed/);
  writeFileSync(join(f.root, "ai", "lib", "untracked.test.mjs"), "changed\n");
  assert.equal(f.run().status, 0);
  assert.equal(calls(), first * 2, "any content change runs the suites again");
});

// Suites are selected from the staged and unstaged lists separately, so a
// staged edit reverted in the work tree selects suites while `git diff HEAD`
// is empty; the key must still differ from the earlier passing state.
test(`${tool} Stop keys staged and unstaged changes separately`, () => {
  const f = fixture(tool, "ai/skills/project-bootstrap/assets/check.sh");
  assert.equal(f.run().status, 0);
  const git = (...args) => assert.equal(spawnSync("git", args, { cwd: f.root, env: f.env, encoding: "utf8" }).status, 0);
  writeFileSync(join(f.root, "ai", "rule.md"), "staged\n");
  git("add", "ai/rule.md");
  writeFileSync(join(f.root, "ai", "rule.md"), "before\n");
  const r = f.run({ STOP_AUDIT_EXIT: "17" });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /contract tests failed/);
});

// Another session can edit a file after the path lists are read and before
// the key is computed; the key must not credit suites chosen from the old
// lists to the edited content.
test(`${tool} Stop keys the paths it selected suites from`, () => {
  const f = fixture(tool, "ai/skills/project-bootstrap/assets/check.sh");
  const realGit = spawnSync("bash", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  const shim = join(f.home, "bin", "git");
  writeFileSync(shim, `#!/bin/bash\nif [ "$1 $2" = "rev-parse HEAD" ] && [ -n "$STOP_RACE_FILE" ]; then printf 'raced\\n' > "$STOP_RACE_FILE"; fi\nexec "${realGit}" "$@"\n`);
  chmodSync(shim, 0o755);
  assert.equal(f.run({ STOP_RACE_FILE: join(f.root, "ai", "rule.md") }).status, 0);
  const r = f.run({ STOP_AUDIT_EXIT: "17" });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /contract tests failed/);
});

// A session without node on PATH selects no suite; its tree state must not
// count as passed for a session that has node.
test(`${tool} Stop keys which suite runners are on PATH`, () => {
  const f = fixture(tool);
  const noNode = join(f.home, "no-node.sh");
  writeFileSync(noNode, 'command() { [ "$1" = -v ] && [ "$2" = node ] && return 1; builtin command "$@"; }\n');
  assert.equal(f.run({ BASH_ENV: noNode }).status, 0);
  assert.ok(!existsSync(f.env.STOP_AUDIT_CALLS), "without node no suite runs");
  const r = f.run({ STOP_AUDIT_EXIT: "17" });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /contract tests failed/);
});

test(`${tool} Stop does not remember a failing tree state as passed`, () => {
  const f = fixture(tool);
  assert.equal(f.run({ STOP_AUDIT_EXIT: "17" }).status, 2);
  const failedCalls = readFileSync(f.env.STOP_AUDIT_CALLS, "utf8").trim().split(/\r?\n/).length;
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /already passed/);
  assert.ok(readFileSync(f.env.STOP_AUDIT_CALLS, "utf8").trim().split(/\r?\n/).length > failedCalls);
});

test(`${tool} Stop does not remember a retry-exhausted tree state as passed`, () => {
  const f = fixture(tool);
  for (const status of [2, 2, 0]) assert.equal(f.run({ STOP_AUDIT_EXIT: "17" }).status, status);
  const r = f.run({ STOP_AUDIT_EXIT: "17" });
  assert.equal(r.status, 2, r.stdout + r.stderr);
});

// Suites take minutes and another session can edit the tree meanwhile, so the
// state they tested may not be the one keyed before they started.
test(`${tool} Stop records nothing when the tree changes while suites run`, () => {
  const f = fixture(tool);
  const rule = join(f.root, "ai", "rule.md");
  writeFileSync(join(f.home, "bin", "node"), `#!/bin/bash\necho "$*" >> "$STOP_AUDIT_CALLS"\n[ -n "$STOP_RACE_FILE" ] && printf 'raced\\n' > "$STOP_RACE_FILE"\nexit "\${STOP_AUDIT_EXIT:-0}"\n`);
  assert.equal(f.run({ STOP_RACE_FILE: rule }).status, 0);
  writeFileSync(rule, "after\n");
  const r = f.run({ STOP_AUDIT_EXIT: "17" });
  assert.equal(r.status, 2, r.stdout + r.stderr);
});

// The suites exist only in ~/.config, so another repository gets no pass file.
test(`${tool} Stop leaves repositories outside ~/.config untouched`, () => {
  const f = fixture(tool);
  assert.equal(f.run({ HOME: tempDir("stop-other-home-") }).status, 0);
  assert.ok(!existsSync(join(f.root, ".git", `${tool}-final-gate-pass`)));
});
}

test("Stop hook registrations outlive the suite budget", () => {
  const template = readFileSync(join(repo, "codex", "config.toml.template"), "utf8");
  const codex = template.split("[[hooks.Stop.hooks]]")[1].split("[[hooks.PermissionRequest]]")[0];
  const settings = JSON.parse(readFileSync(join(repo, "claude", "settings.json"), "utf8"));
  const claude = settings.hooks.Stop.flatMap((group) => group.hooks).find((hook) => hook.command.endsWith("stop-handler.sh"));
  // Both products specify command-hook timeout in seconds, not milliseconds.
  for (const [tool, seconds] of [["codex", Number(codex.match(/timeout = (\d+)/)[1])], ["claude", claude.timeout]]) {
    const source = readFileSync(join(repo, tool, "hooks", tool === "codex" ? "stop-gate.sh" : "stop-handler.sh"), "utf8");
    const budget = Number(source.match(/SUITE_TIMEOUT=(\d+)/)[1]);
    assert.ok(seconds >= budget + 10, `${tool} registration must allow the bounded suites to finish`);
    assert.ok(seconds <= budget + 60, `${tool} registration must remain bounded, not hours long`);
  }
});

for (const tool of ["codex", "claude"]) {
  test(`${tool} Stop formats a tracked Unicode filename`, () => {
    const f = fixture(tool);
    const name = "한글.lua";
    const file = join(f.root, name);
    writeFileSync(file, "before\n");
    for (const args of [["add", name], ["commit", "-qm", "unicode fixture"]]) {
      const r = spawnSync("git", args, { cwd: f.root, env: f.env, encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
    }
    writeFileSync(file, "after\n");
    f.edited(file);
    const stylua = join(f.home, "bin", "stylua");
    writeFileSync(stylua, '#!/bin/bash\nprintf formatted > "$1"\n');
    chmodSync(stylua, 0o755);
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(file, "utf8"), "formatted");
    if (tool === "codex") {
      assert.deepEqual(JSON.parse(result.stdout), {
        systemMessage: "[codex final-gate] auto-formatted 1 file(s)",
      });
    } else {
      assert.match(result.stdout, /\[final-gate\] auto-formatted 1 file\(s\)/);
    }
  });
}

test("codex Stop preserves stderr blocking and allows stop after two retries", () => {
  const f = fixture("codex");
  for (const attempt of [1, 2]) {
    const result = f.run({ STOP_AUDIT_EXIT: "17" });
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, new RegExp(`contract tests failed \\(attempt ${attempt}/2\\)`));
  }
  const result = f.run({ STOP_AUDIT_EXIT: "17" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /failed after 2 retries\. Allowing stop/);
});

// ── Stop runs no type checker ──────────────────────────────────────────────
// The fixture has everything the removed checkers keyed on (tsconfig.json with
// node_modules/.bin/tsc, go.mod); the npx and go shims log any tsc or vet run.
function checkerShimFixture(tool, files) {
  const f = fixture(tool);
  writeFileSync(join(f.root, "tsconfig.json"), "{}\n");
  writeFileSync(join(f.root, "go.mod"), "module fixture\n");
  mkdirSync(join(f.root, "node_modules", ".bin"), { recursive: true });
  writeFileSync(join(f.root, "node_modules", ".bin", "tsc"), "");
  const log = join(f.home, "checkers");
  for (const name of ["npx", "go"]) {
    writeFileSync(join(f.home, "bin", name),
      `#!/bin/bash\ncase "$1" in tsc|vet) echo "${name} $1" >> "$STOP_CHECKERS"; exit 1 ;; esac\nexit 0\n`);
    chmodSync(join(f.home, "bin", name), 0o755);
  }
  const gitEnv = f["env"];
  for (const name of files) writeFileSync(join(f.root, name), "before\n");
  for (const args of [["add", "."], ["commit", "-qm", "sources"]]) {
    const r = spawnSync("git", args, { cwd: f.root, env: gitEnv, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  }
  for (const name of files) writeFileSync(join(f.root, name), "after\n");
  return { ...f, log, runWith: () => f.run({ STOP_CHECKERS: log }) };
}

for (const tool of ["codex", "claude"]) {
  describe(`${tool} Stop runs no type checker`, { skip: isWindows && "checker shims are bash scripts" }, () => {
    for (const [lang, files] of [["TypeScript", ["a.ts", "b.tsx"]], ["Go", ["main.go"]]]) {
      test(`for a ${lang} change`, () => {
        const f = checkerShimFixture(tool, files);
        const r = f.runWith();
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.equal(existsSync(f.log), false, existsSync(f.log) ? readFileSync(f.log, "utf8") : "");
      });
    }
  });
}
