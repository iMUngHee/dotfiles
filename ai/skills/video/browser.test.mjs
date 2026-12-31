import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { renderBrowser } from "./browser.mjs";

function cache(t) {
  const home = mkdtempSync(join(tmpdir(), "browser cache "));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const file = (...parts) => {
    const path = join(home, ...parts);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "", { mode: 0o755 });
    return path;
  };
  return { home, file };
}

for (const [platform, root, build, name] of [
  ["linux", ".cache", "linux64", "chrome-headless-shell"],
  ["darwin", "Library/Caches", "mac-arm64", "chrome-headless-shell"],
  ["win32", "Local", "win64", "chrome-headless-shell.exe"],
]) {
  test(`${platform} uses the latest complete Playwright shell unless explicitly overridden`, t => {
    const { home, file } = cache(t);
    const env = { LOCALAPPDATA: join(home, "Local"), PATH: home };
    const shell = revision => join(root, "ms-playwright", "chromium_headless_shell-" + revision, "chrome-headless-shell-" + build);
    file(shell(999), name);
    const latest = file(shell(1000), name);
    file(shell(1001), "incomplete");
    assert.equal(renderBrowser(platform, env, home), latest);
    const custom = file("custom", "chromium_headless_shell-23", "chrome-headless-shell-" + build, name);
    env.PLAYWRIGHT_BROWSERS_PATH = join(home, "custom");
    assert.equal(renderBrowser(platform, env, home), custom);
    env.BROWSER_EXECUTABLE = file("chosen browser");
    assert.equal(renderBrowser(platform, env, home), env.BROWSER_EXECUTABLE);
  });
}

test("automatic fallback skips Brave even when the desktop browser prefers it", t => {
  const { home, file } = cache(t);
  file("BraveSoftware/Brave-Origin/Application/brave.exe");
  const edge = file("Microsoft/Edge/Application/msedge.exe");
  assert.equal(renderBrowser("win32", { LOCALAPPDATA: home }, home), edge);
});

test("a Brave launcher pointing at a generic binary is still opt-in", { skip: process.platform === "win32" }, t => {
  const { home, file } = cache(t);
  const binary = file("BraveSoftware/Brave-Origin/Application/chrome.exe");
  const launcher = join(dirname(binary), "brave.exe");
  symlinkSync(binary, launcher);
  assert.equal(renderBrowser("win32", { LOCALAPPDATA: home }, home), undefined);
  assert.equal(renderBrowser("win32", { BROWSER_EXECUTABLE: launcher }, home), launcher);
});
