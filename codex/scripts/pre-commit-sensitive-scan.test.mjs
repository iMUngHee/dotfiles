import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const scanner = join(dirname(fileURLToPath(import.meta.url)), "pre-commit-sensitive-scan.sh").replaceAll("\\", "/");
const bash = process.platform === "win32" ? join(process.env.ProgramFiles, "Git", "bin", "bash.exe") : "bash";
const ticket = "TASK" + "-123";

async function fixture(t, content, filename = "notes.md") {
  const root = await mkdtemp(join(tmpdir(), "sensitive-scan-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-b", "main"], { cwd: root, stdio: "ignore" });
  if (content !== undefined) {
    await writeFile(join(root, filename), content);
    execFileSync("git", ["add", "--", filename], { cwd: root });
  }
  return {
    root,
    run: () => spawnSync(bash, [scanner], { cwd: root, encoding: "utf8" }),
  };
}

test("standard hash and encoding names pass in content and filenames", async (t) => {
  const f = await fixture(t, "Verify the SHA-256 digest of UTF-16 and UTF-32 input.\n", "UTF-16-notes.md");
  const result = f.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS SensitiveInfo: 1 staged file/);
});

test("a real ticket after standard hash and encoding names is still reported", async (t) => {
  const f = await fixture(t, `SHA-256 UTF-16 UTF-32 ${ticket}\n`);
  const result = f.run();
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.ok(result.stdout.includes(`ticket-like identifier (${ticket})`));
});

for (const candidate of ["SHA-" + "2567", "UTF-" + "160"]) {
  test(`the standard-name exceptions warn on ${candidate}`, async (t) => {
    const f = await fixture(t, `${candidate}\n`);
    const result = f.run();
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.ok(result.stdout.includes(`ticket-like identifier (${candidate})`));
  });
}

test("token detection remains fatal after standard hash and encoding names", async (t) => {
  const f = await fixture(t, "SHA-256 UTF-16 UTF-32 " + "AKIA" + "A".repeat(16) + "\n");
  const result = f.run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /token-like secret/);
});

for (const filename of ["검증.md", 'quote"notes.md', "line\nnotes.md"]) {
  test(`token detection reads a quoted staged path: ${JSON.stringify(filename)}`, {
    skip: process.platform === "win32" && /["\n]/.test(filename) && "filename is not supported on Windows",
  }, async (t) => {
    const f = await fixture(t, "AKIA" + "A".repeat(16) + "\n", filename);
    const result = f.run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /token-like secret/);
  });
}

test("ticket detection reads the index rather than unstaged content", async (t) => {
  const f = await fixture(t, `${ticket}\n`);
  await writeFile(join(f.root, "notes.md"), "SHA-256\n");
  const result = f.run();
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.ok(result.stdout.includes(`ticket-like identifier (${ticket})`));
});

test("ticket identifiers in staged filenames remain warnings", async (t) => {
  const f = await fixture(t, "plain text\n", `${ticket}.md`);
  const result = f.run();
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.ok(result.stdout.includes(`ticket-like identifier (${ticket})`));
});

// Commits the first content, then stages the second over it.
async function change(t, before, after, filename = "notes.md") {
  const f = await fixture(t, before, filename);
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.hooksPath=/dev/null", "commit", "-qm", "base"], { cwd: f.root });
  await writeFile(join(f.root, filename), after);
  execFileSync("git", ["add", "--", filename], { cwd: f.root });
  return f;
}

test("a ticket on a line the commit leaves alone passes", async (t) => {
  const f = await change(t, `${ticket}\nold\n`, `${ticket}\nnew\n`, `${ticket}.md`);
  const result = f.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("removing a ticket passes", async (t) => {
  const result = (await change(t, `${ticket}\nkept\n`, "kept\n")).run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

for (const line of [ticket, `++ ${ticket}`, `@@ ${ticket}`]) {
  test(`a ticket on an added line of a tracked file warns: ${line.slice(0, 2)}`, async (t) => {
    const result = (await change(t, "old\n", `old\n${line}\n`)).run();
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.ok(result.stdout.includes(`ticket-like identifier (${ticket})`));
  });
}

test("a token on a line the commit leaves alone still fails", async (t) => {
  const token = "AKIA" + "A".repeat(16);
  const result = (await change(t, `${token}\nold\n`, `${token}\nnew\n`)).run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /token-like secret/);
});

test("ordinary hyphenated names containing sk pass", async (t) => {
  const result = (await fixture(t, "task-" + "management-dashboard-v2")).run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

for (const prefix of ["sk-", "sk-ant-", "sk-proj-"]) {
  test(`a quoted ${prefix} key fails with only its masked value`, async (t) => {
    const key = prefix + "a".repeat(20) + "_end";
    const result = (await fixture(t, `key="${key}"`)).run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.ok(result.stdout.includes(`token-like secret (${key.slice(0, 6)}..._end)`), result.stdout);
    assert.ok(!result.stdout.includes(key));
  });
}

test("an empty index passes", async (t) => {
  const result = (await fixture(t)).run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS SensitiveInfo: no staged files/);
});

for (const bytes of [131072, 1048576]) {
  const padding = "line of padding\n".repeat(bytes / 16);
  test(`a ticket after ${bytes} bytes of staged text warns`, async (t) => {
    const result = (await fixture(t, padding + ticket + "\n")).run();
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.ok(result.stdout.includes(`ticket-like identifier (${ticket})`));
  });

  test(`${bytes} bytes of clean staged text pass`, async (t) => {
    const result = (await fixture(t, padding)).run();
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
}

for (const command of ["diff", "show"]) {
  test(`git ${command} failure stops the scan`, async (t) => {
    const f = await fixture(t, "text\n");
    // Git for Windows can prepend its own binaries ahead of a PATH shim.
    const result = spawnSync(bash, ["-c", `
      git() { if [[ "$1" == ${command} ]]; then return 128; fi; command git "$@"; }
      export -f git
      exec bash "$1"
    `, "_", scanner], { cwd: f.root, encoding: "utf8" });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /FAIL SensitiveInfo/);
    assert.doesNotMatch(result.stdout, /PASS SensitiveInfo/);
  });
}

test("a staged gitlink has a path to scan but no blob to read", async (t) => {
  const f = await fixture(t);
  execFileSync("git", ["update-index", "--add", "--cacheinfo", "160000", "1".repeat(40), "module"], { cwd: f.root });
  const result = f.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /1 staged file/);
});
