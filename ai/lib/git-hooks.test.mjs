import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { env as processEnv } from "node:process";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const repo = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

// Do not inherit the repository a calling Git hook selected.
const baseEnv = { ...processEnv };
for (const key of execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n")) delete baseEnv[key];

// A repository with the real git hooks and stand-ins for the two scripts
// post-merge calls. Each stand-in logs the checkout it ran from.
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "git-hooks-"));
  roots.push(root);
  const main = join(root, "main");
  const log = join(root, "calls.log");
  const script = (path, body) => {
    mkdirSync(dirname(join(main, path)), { recursive: true });
    writeFileSync(join(main, path), `#!/bin/bash\n${body}\n`);
    chmodSync(join(main, path), 0o755);
  };
  mkdirSync(join(main, "githooks"), { recursive: true });
  for (const hook of ["post-merge", "post-rewrite"]) {
    copyFileSync(join(repo, "githooks", hook), join(main, "githooks", hook));
    chmodSync(join(main, "githooks", hook), 0o755);
  }
  script("ai/scripts/bootstrap.sh", 'echo "deploy" >> "$CALLS"; exit "${DEPLOY_EXIT:-0}"');
  script("ai/scripts/vendor.sh", `case "$1" in
check) printf 'NAME KIND REF INSTALLED STATE\\narchify release latest 1 %s\\n' "\${VENDOR_STATE:-update}"; exit "\${CHECK_EXIT:-0}" ;;
sync) echo "vendor \${*:2}" >> "$CALLS"; exit "\${SYNC_EXIT:-0}" ;;
esac`);
  const run = (cwd, args, extra = {}) => {
    const result = spawnSync("git", args, { cwd, env: { ...baseEnv, CALLS: log, ...extra }, encoding: "utf8" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout + result.stderr;
  };
  const commit = (cwd, path, text) => {
    writeFileSync(join(cwd, path), text);
    run(cwd, ["add", path]);
    run(cwd, ["commit", "-qm", `change ${path}`]);
  };
  run(main, ["init", "-q", "-b", "main"]);
  for (const [key, value] of [["user.email", "fixture@example.com"], ["user.name", "Fixture"]]) run(main, ["config", key, value]);
  run(main, ["add", "-A"]);
  run(main, ["commit", "-qm", "base"]);
  // `next` changes a deployed tier; `topic` is behind it with a commit of its own.
  run(main, ["branch", "topic"]);
  run(main, ["switch", "-qc", "next"]);
  commit(main, "ai/rule.md", "next\n");
  run(main, ["switch", "-q", "main"]);
  // The absolute path bootstrap.sh registers, shared by every worktree.
  run(main, ["config", "core.hooksPath", join(main, "githooks")]);
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8") : "");
  return { root, main, run, commit, calls };
}

test("a merge and a rebase in the main checkout deploy it and sync vendored code", () => {
  const merged = fixture();
  merged.run(merged.main, ["merge", "-q", "next"]);
  assert.equal(merged.calls(), "deploy\nvendor archify\n");

  const rebased = fixture();
  rebased.commit(rebased.main, "note.txt", "local\n");
  rebased.run(rebased.main, ["rebase", "-q", "next"]);
  assert.equal(rebased.calls(), "deploy\nvendor archify\n");
});

for (const command of ["merge", "rebase"]) {
  test(`a ${command} in a linked worktree deploys nothing`, () => {
    const f = fixture();
    const linked = join(f.root, "linked");
    f.run(f.main, ["worktree", "add", "-q", linked, "topic"]);
    f.commit(linked, "note.txt", "local\n");
    const output = f.run(linked, command === "merge" ? ["merge", "--no-edit", "next"] : ["rebase", "next"]);
    assert.equal(f.calls(), "");
    assert.match(output, /linked worktree/);
    assert.equal(readFileSync(join(linked, "ai/rule.md"), "utf8"), "next\n", `the ${command} itself finished`);
  });
}

for (const [label, env, expected] of [
  ["both succeed", {}, ["deploy ok", "vendor ok"]],
  ["vendored code is current", { VENDOR_STATE: "ok" }, ["deploy ok", "vendor ok"]],
  ["only the deploy fails", { DEPLOY_EXIT: "3" }, ["deploy FAILED (exit 3)", "vendor ok"]],
  ["only the vendor sync fails", { SYNC_EXIT: "1" }, ["deploy ok", "vendor FAILED (exit 1)"]],
  ["only the vendor check fails", { CHECK_EXIT: "2" }, ["deploy ok", "vendor FAILED (exit 2)"]],
]) {
  test(`post-merge reports the deploy and vendored code separately when ${label}`, () => {
    const f = fixture();
    const output = f.run(f.main, ["merge", "next"], env);
    const results = output.split("\n").filter((line) => /^\[post-merge\] (deploy|vendor) (ok|FAILED)/.test(line));
    assert.deepEqual(results.map((line) => line.replace("[post-merge] ", "").replace(/:.*/, "")), expected, output);
  });
}
