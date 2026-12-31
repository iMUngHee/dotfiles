import { accessSync, constants, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { executableFor } from "../browser/scripts/selection.js";

function usable(file) {
  try {
    if (/brave/i.test(basename(file))) return false;
    accessSync(file, constants.X_OK);
    return statSync(file).isFile() && !/brave/i.test(basename(realpathSync(file)));
  } catch {
    return false;
  }
}

function directories(path) {
  try {
    return readdirSync(path, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  }
}

function playwrightShell(cache, platform) {
  const builds = directories(cache).filter(name => /^chromium_headless_shell-\d+$/.test(name));
  builds.sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  const binary = platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
  for (const build of builds) {
    const root = join(cache, build);
    for (const dir of directories(root)) {
      if (!dir.startsWith("chrome-headless-shell-")) continue;
      const file = join(root, dir, binary);
      if (usable(file)) return file;
    }
  }
}

export function renderBrowser(platform = process.platform, env = process.env, home = homedir()) {
  if (env.BROWSER_EXECUTABLE) return env.BROWSER_EXECUTABLE;
  const custom = env.PLAYWRIGHT_BROWSERS_PATH;
  if (custom && custom !== "0") {
    const shell = playwrightShell(custom, platform);
    if (shell) return shell;
  }
  const cache = platform === "darwin" ? join(home, "Library", "Caches")
    : platform === "win32" ? env.LOCALAPPDATA || join(home, "AppData", "Local")
    : env.XDG_CACHE_HOME || join(home, ".cache");
  return playwrightShell(join(cache, "ms-playwright"), platform) ?? executableFor(platform, env, false, usable);
}
