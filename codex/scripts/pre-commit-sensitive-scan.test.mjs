import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const source = join(dirname(fileURLToPath(import.meta.url)), "pre-commit-sensitive-scan.sh");
const bash = process.platform === "win32" ? join(process.env.ProgramFiles, "Git", "bin", "bash.exe") : "bash";
const token = "AKIA" + "A".repeat(16);

// The scanner runs from a folder of its own, so this machine's private patterns stay out of the tests.
async function fixture(t, content, { filename = "notes.md", patterns } = {}) {
  const root = await mkdtemp(join(tmpdir(), "sensitive-scan-"));
  const tool = await mkdtemp(join(tmpdir(), "sensitive-scanner-"));
  t.after(() => Promise.all([root, tool].map((path) => rm(path, { recursive: true, force: true }))));
  const scanner = join(tool, "scan.sh").replaceAll("\\", "/");
  await copyFile(source, scanner);
  if (patterns) await writeFile(join(tool, "sensitive-patterns.local"), patterns);
  execFileSync("git", ["init", "-b", "main"], { cwd: root, stdio: "ignore" });
  if (content !== undefined) {
    await writeFile(join(root, filename), content);
    execFileSync("git", ["add", "--", filename], { cwd: root });
  }
  return {
    root,
    scanner,
    git: (...args) => execFileSync("git", [
      "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.hooksPath=/dev/null", ...args,
    ], { cwd: root, encoding: "utf8" }),
    run: (...args) => spawnSync(bash, [scanner, ...args], { cwd: root, encoding: "utf8" }),
  };
}

test("public identifiers shaped like a ticket pass in content and filenames", async (t) => {
  const f = await fixture(t, "SHA-256 UTF-16 ISO-8601 CVE-2026-1234 RUSTSEC-2026-0001 AIP-158\n", { filename: "RFC-2119.md" });
  const result = f.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS SensitiveInfo: 1 staged file/);
});

const patterns = String.raw`INTERNAL_HOSTNAME_RE='wiki\.corp\.example'
INTERNAL_EMAIL_RE='[a-z.]+@corp\.example'
INTERNAL_TICKET_RE='\bACME-[0-9]+\b'
`;
for (const [kind, text] of [["hostname", "wiki.corp.example"], ["email", "a.b@corp.example"], ["ticket", "ACME-7"]]) {
  test(`an internal ${kind} this machine names fails in content and filenames`, async (t) => {
    for (const f of [
      await fixture(t, `RUSTSEC-2026-0001 ${text}\n`, { patterns }),
      await fixture(t, "plain text\n", { filename: `${text}.md`, patterns }),
    ]) {
      const result = f.run();
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.ok(result.stdout.includes(`internal ${kind} (`), result.stdout);
    }
  });
}

test("a linked worktree's scan uses the main checkout's untracked patterns", async (t) => {
  const main = await mkdtemp(join(tmpdir(), "sensitive-main-"));
  const [linked, other] = [`${main}-linked`, `${main}-other`];
  t.after(() => Promise.all([main, linked, other].map((path) => rm(path, { recursive: true, force: true }))));
  const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const scripts = join("codex", "scripts");
  await mkdir(join(main, scripts), { recursive: true });
  await copyFile(source, join(main, scripts, "pre-commit-sensitive-scan.sh"));
  git(main, "init", "-b", "main");
  git(main, "add", ".");
  git(main, "commit", "-m", "scan");
  git(main, "worktree", "add", linked);
  await writeFile(join(main, scripts, "sensitive-patterns.local"), patterns);
  await mkdir(join(other, scripts), { recursive: true });
  git(other, "init", "-b", "main");
  await writeFile(join(other, scripts, "sensitive-patterns.local"), "INTERNAL_TICKET_RE='never'\n");

  const scanner = join(linked, scripts, "pre-commit-sensitive-scan.sh").replaceAll("\\", "/");
  for (const cwd of [linked, other]) {
    await writeFile(join(cwd, "notes.md"), "ACME-7\n");
    git(cwd, "add", "notes.md");
    // git runs a hook with GIT_DIR naming the repository being committed.
    const env = { ...process.env, GIT_DIR: git(cwd, "rev-parse", "--absolute-git-dir").trim() };
    const result = spawnSync(bash, [scanner], { cwd, encoding: "utf8", env });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /internal ticket \(ACME-7\)/);
  }
});

for (const filename of ["검증.md", 'quote"notes.md', "line\nnotes.md"]) {
  test(`token detection reads a quoted staged path: ${JSON.stringify(filename)}`, {
    skip: process.platform === "win32" && /["\n]/.test(filename) && "filename is not supported on Windows",
  }, async (t) => {
    const f = await fixture(t, token + "\n", { filename });
    const result = f.run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /token-like secret/);
  });
}

test("the scan reads the index rather than unstaged content", async (t) => {
  const f = await fixture(t, `${token}\n`);
  await writeFile(join(f.root, "notes.md"), "clean\n");
  const result = f.run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /token-like secret/);
});

test("a token on a line the commit leaves alone still fails", async (t) => {
  const f = await fixture(t, `${token}\nold\n`);
  f.git("commit", "-qm", "base");
  await writeFile(join(f.root, "notes.md"), `${token}\nnew\n`);
  execFileSync("git", ["add", "--", "notes.md"], { cwd: f.root });
  const result = f.run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /token-like secret/);
});

test("ordinary hyphenated names containing sk pass", async (t) => {
  const result = (await fixture(t, "task-" + "management-dashboard-v2")).run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

for (const prefix of ["sk-", "sk-ant-", "sk-proj-"]) {
  test(`a ${prefix} key, quoted or alone on its line, fails with only its masked value`, async (t) => {
    const key = prefix + "a".repeat(20) + "_end";
    for (const text of [`key="${key}"`, key]) {
      const result = (await fixture(t, text)).run();
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.ok(result.stdout.includes(`token-like secret (${key.slice(0, 6)}..._end)`), result.stdout);
      assert.ok(!result.stdout.includes(key));
    }
  });
}

test("a Google API key fails, and a shorter name with its prefix passes", async (t) => {
  const key = "AIza" + "a_B-1".repeat(7);
  const result = (await fixture(t, `key="${key}"`)).run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.ok(result.stdout.includes(`token-like secret (${key.slice(0, 6)}...${key.slice(-4)})`), result.stdout);
  assert.equal((await fixture(t, key.slice(0, -1))).run().status, 0);
});

test("an empty index passes", async (t) => {
  const result = (await fixture(t)).run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS SensitiveInfo: no staged files/);
});

for (const bytes of [131072, 1048576]) {
  const padding = "line of padding\n".repeat(bytes / 16);
  test(`a token after ${bytes} bytes of staged text fails`, async (t) => {
    const result = (await fixture(t, `${padding}${token}\n`)).run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /token-like secret/);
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
    `, "_", f.scanner], { cwd: f.root, encoding: "utf8" });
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

test("reviewing an unstaged file ignores the unrelated staged file", async (t) => {
  const f = await fixture(t, "safe\n", { filename: "A" });
  await writeFile(join(f.root, "B"), token);
  const result = f.run("--worktree", "B");
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /B: token-like secret/);
  assert.ok(!result.stdout.includes(token));
  assert.match(f.run().stdout, /PASS SensitiveInfo: 1 staged file/);
});

test("a named review reads exactly the requested paths and version", async (t) => {
  const name = "-old notes.md";
  const f = await fixture(t, token, { filename: name });
  const { git } = f;
  git("commit", "-qm", "first");
  const first = git("rev-parse", "HEAD").trim();
  await writeFile(join(f.root, name), "clean\n");
  git("add", "--", name);
  git("commit", "-qm", "second");
  await writeFile(join(f.root, "safe.md"), "safe\n");
  await writeFile(join(f.root, name), token);
  git("add", ".");
  await writeFile(join(f.root, name), "clean again\n");
  for (const args of [["--index", "safe.md", name], ["--commit", first, name]]) {
    const result = f.run(...args);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /-old notes.md: token-like secret/);
  }
  for (const args of [["--worktree", name], ["--index", "safe.md"], ["--commit", "HEAD", name]]) {
    const result = f.run(...args);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /PASS SensitiveInfo: 1 /);
  }
});

test("a missing review input cannot silently pass or fall back to staged content", async (t) => {
  const f = await fixture(t, "clean\n");
  for (const args of [["--index"], ["--index", "missing"], ["--worktree", "missing"],
    ["--worktree", "../notes.md"], ["--commit"], ["--commit", "bad-ref", "notes.md"], ["--typo", "notes.md"]]) {
    const result = f.run(...args);
    assert.notEqual(result.status, 0, args.join(" "));
    assert.match(result.stdout, /FAIL SensitiveInfo/);
  }
});

test("worktree review reads link names without following links", { skip: process.platform === "win32" }, async (t) => {
  const f = await fixture(t, token);
  await symlink("notes.md", join(f.root, "link"));
  await symlink(token, join(f.root, "broken"));
  await symlink(".", join(f.root, "dir"));
  assert.equal(f.run("--worktree", "link").status, 0);
  assert.match(f.run("--worktree", "broken").stdout, /token-like secret/);
  assert.match(f.run("--worktree", "dir/notes.md").stdout, /could not read/);
});

test("review reports binary content left unchecked", async (t) => {
  const f = await fixture(t, "\0binary\n");
  assert.match(f.run("--index", "notes.md").stdout, /SKIP SensitiveInfo: binary/);
});
