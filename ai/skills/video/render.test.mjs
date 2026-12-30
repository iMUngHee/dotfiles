import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { vendor } from "../browser/scripts/devtools.js";
import { executableFor } from "../browser/scripts/selection.js";

const script = fileURLToPath(new URL("./render.mjs", import.meta.url));
const browser = executableFor(process.platform, process.env);
const skip = !existsSync(join(vendor, "chrome-devtools-mcp/node_modules")) ? "chrome-devtools-mcp is not installed"
  : !browser || !existsSync(browser) ? "no Chromium browser found" : false;

function folder(t, scene) {
  const cwd = mkdtempSync(join(tmpdir(), "video test #1 "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "scene.html"), `<!doctype html><meta charset="utf-8"><body style="margin:0">${scene}`);
  return cwd;
}
function render(cwd, args, env = {}) {
  const run = spawnSync(process.execPath, [script, "scene.html", ...args], { cwd, encoding: "utf8", env: { ...process.env, ...env } });
  return { status: run.status, message: run.stderr.trim(), files: readdirSync(cwd).filter(name => name !== "scene.html") };
}

test("a missing browser driver gives one installation command and leaves no output", t => {
  const cwd = folder(t, "");
  const run = render(cwd, ["frame.png"], { AI_VENDOR_DIR: cwd });
  assert.equal(run.status, 1);
  assert.match(run.message, /^video: .*vendor\.(sh|ps1)"? sync chrome-devtools-mcp$/);
  assert.deepEqual(run.files, []);
});

test("a scene that measures the window while loading fills the picture", { skip }, t => {
  const cwd = folder(t, `<canvas></canvas><script>
    window.size = [640, 360]; window.duration = 1;
    const canvas = document.querySelector("canvas"); canvas.width = innerWidth; canvas.height = innerHeight;
    window.seek = () => { if (canvas.width !== 640 || canvas.height !== 360) throw new Error("loaded at " + canvas.width); };
  </script>`);
  assert.deepEqual(render(cwd, ["frame.png", "0.5"]), { status: 0, message: "", files: ["frame.png"] });
  const png = readFileSync(join(cwd, "frame.png"));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [640, 360]);
});

for (const [name, scene, message] of [
  ["a missing file", '<img src="missing.png"><script>window.duration = 1; window.seek = () => {};</script>', /^video: .*missing\.png$/],
  ["a script error while loading", "<script>window.duration = 1; window.seek = () => {}; nothing.here();</script>", /^video: .*nothing is not defined/],
  ["an error in seek", '<script>window.duration = 1; window.seek = () => { throw new Error("no frame"); };</script>', /^video: .*no frame/],
]) {
  test(`${name} stops the export with its reason and leaves no output`, { skip }, t => {
    const run = render(folder(t, scene), ["frame.png"]);
    assert.equal(run.status, 1);
    assert.match(run.message, message);
    assert.deepEqual(run.files, []);
  });
}
