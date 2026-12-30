// macOS ships bash 3.2, which rejects syntax that newer versions accept, such
// as `$( case x in a) … esac )`, and then stops halfway through a deployment.
// This finds syntax errors only: `bash -n` skips `"$( … )"` in quotes and
// accepts `declare -A` and `${v,,}`. The deployment tests of the macOS CI job
// run the scripts for real.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const IMAGE = "docker.io/library/bash:3.2";
const PARSE = 'n=0; while IFS= read -r file; do n=$((n+1)); bash -n "$file" || bad=1; done; echo "$n"; exit "${bad:-0}"';

function firstLine(file) {
  const buffer = Buffer.alloc(80);
  const handle = openSync(path.join(ROOT, file), "r");
  try {
    return buffer.toString("latin1", 0, readSync(handle, buffer)).split("\n")[0];
  } finally {
    closeSync(handle);
  }
}

function scripts() {
  // Mode 100…: regular files, without links and submodules.
  const staged = execFileSync("git", ["ls-files", "-s"], { cwd: ROOT, encoding: "utf8" });
  const files = staged.split("\n").filter((line) => line.startsWith("100")).map((line) => line.split("\t")[1]);
  return files.filter((file) => /^#!.*\b(ba)?sh\b/.test(firstLine(file)));
}

function bash3() {
  if (process.platform === "darwin") return { command: "/bin/bash", args: ["-c", PARSE.replace("bash -n", "/bin/bash -n")] };
  const found = spawnSync("podman", ["image", "exists", IMAGE]);
  if (found.status !== 0) return null;
  return { command: "podman", args: ["run", "--rm", "-i", "--network", "none", "-v", `${ROOT}:/repo:ro`, "-w", "/repo", IMAGE, "bash", "-c", PARSE] };
}

test("bash 3.2 parses every shell script", (t) => {
  const shell = bash3();
  if (!shell) return t.skip(`no bash 3.2 here; run it on macOS or after podman pull ${IMAGE}`);
  const files = scripts();
  assert.ok(files.length > 20, `only ${files.length} scripts found`);
  const run = spawnSync(shell.command, shell.args, { cwd: ROOT, input: `${files.join("\n")}\n`, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(Number(run.stdout), files.length, "not every script was parsed");
});
