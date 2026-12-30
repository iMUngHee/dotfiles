import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/temporary.js", import.meta.url));
const gone = spawnSync(process.execPath, ["-e", ""]).pid;
// A process of another user on every system: init, launchd or System.
const foreign = process.platform === "win32" ? 4 : 1;
const entry = fields => ({ token: randomUUID(), pid: process.pid, seconds: 600, reserved: Date.now(), ...fields });

// Reserves one place against the given record and returns the tokens left in it.
function reserve(t, record) {
  const dir = mkdtempSync(join(tmpdir(), "browser-temporary-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "profile.temporary.json");
  writeFileSync(file, typeof record === "string" ? record : JSON.stringify(record));
  const result = spawnSync(process.execPath, ["-e",
    `require(${JSON.stringify(script)}).reserveTemporary(false, false).catch(e => { console.error(e.message); process.exit(1); })`],
    // No driver is installed there, so asking a DevTools daemon fails.
    { encoding: "utf8", env: { ...process.env, BROWSER_PROFILE_DIR: join(dir, "profile"), AI_VENDOR_DIR: dir } });
  return { ...result, tokens: JSON.parse(readFileSync(file, "utf8")).map(({ token }) => token) };
}

for (const [name, record] of [
  ["an empty record", ""],
  ["a truncated record", '[{"token":"ab-'],
  ["a record that is not a list", "{}"],
  ["entries with missing fields", [{}, null, { token: 1 }]],
]) {
  test(name + " does not block a launch", t => {
    const { status, stderr, tokens } = reserve(t, record);
    assert.equal(status, 0, stderr);
    assert.equal(tokens.length, 1);
  });
}

test("a full list from before a restart frees every place", t => {
  const { status, stderr, tokens } = reserve(t, Array.from({ length: 12 }, () => entry({ reserved: 1 })));
  assert.equal(status, 0, stderr);
  assert.equal(tokens.length, 1);
});

test("a number taken over by another user's process frees its place", { skip: process.getuid?.() === 0 }, t => {
  const native = entry({ token: "ab-" + "0".repeat(24) + "." + randomUUID(), pid: foreign });
  const { status, stderr, tokens } = reserve(t, [native]);
  assert.equal(status, 0, stderr);
  assert.ok(!tokens.includes(native.token));
});

test("a DevTools daemon that does not answer holds one place and blocks nothing", t => {
  const silent = entry({ pid: gone });
  const { status, stderr, tokens } = reserve(t, [silent]);
  assert.equal(status, 0, stderr);
  assert.ok(tokens.includes(silent.token));
  assert.equal(tokens.length, 2);
});

test("twelve live browsers refuse the next one and name how to stop them", t => {
  const live = Array.from({ length: 12 }, () => entry());
  const { status, stderr } = reserve(t, live);
  assert.equal(status, 1);
  for (const { token } of live) assert.ok(stderr.includes("--session " + token + " stop"));
});
