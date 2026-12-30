import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("a missing browser driver gives one installation command and leaves no output", t => {
  const cwd = mkdtempSync(join(tmpdir(), "video-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const script = fileURLToPath(new URL("./render.mjs", import.meta.url));
  writeFileSync(join(cwd, "scene.html"), "<!doctype html>");
  const result = spawnSync(process.execPath, [script, "scene.html", "frame.png"], {
    cwd, encoding: "utf8", env: { ...process.env, AI_VENDOR_DIR: cwd },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr.trim(), /^video: .*vendor\.(sh|ps1)"? sync chrome-devtools-mcp$/);
  assert.equal(existsSync(join(cwd, "frame.png")), false);
});
