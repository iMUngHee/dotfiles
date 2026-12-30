const { spawnSync } = require("node:child_process");
const { accessSync, constants, readFileSync, statSync } = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");

function headlessHost(platform, env) {
  return platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY;
}

function query(cmd, args) {
  const result = spawnSync(cmd, args, { encoding: "utf8", timeout: 5000, windowsHide: true });
  return result.status === 0 ? result.stdout.trim() : "";
}

function desktopBrowser(platform, run = query) {
  if (platform === "darwin") {
    // Launch Services resolves the HTTPS handler without opening a page.
    const source = 'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("https://example.org")).lastPathComponent.js';
    const app = run("/usr/bin/osascript", ["-l", "JavaScript", "-e", source]).trim();
    if (!app) throw new Error("Could not identify the Mac default browser. Specify --browser safari, whale or chromium.");
    if (app === "Safari.app") return "safari";
    if (app === "Whale.app") return "whale";
  }
  if (platform === "win32") {
    const key = "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice";
    const result = run(join(process.env.SystemRoot || "C:\\Windows", "System32/reg.exe"), ["query", key, "/v", "ProgId"]);
    if (/REG_SZ\s+\S*Whale/i.test(result)) return "whale";
  }
  return "chromium";
}

function executable(path) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function executableFor(platform, env, whale, canRun = executable) {
  const override = env.BROWSER_EXECUTABLE;
  if (override && (!whale || /(?:^|[\\/])(?:naver-)?whale(?:-stable|\.exe)?$/i.test(override))) return override;
  let paths = [];
  if (platform === "linux") {
    // Non-login shells can omit distro and Snap launchers from PATH.
    const dirs = [...new Set([...(env.PATH || "").split(":").filter(d => d.startsWith("/")), "/usr/bin", "/snap/bin"])];
    const lookup = name => dirs.map(dir => dir + "/" + name);
    paths = whale ? ["naver-whale", "naver-whale-stable", "whale"].flatMap(lookup) : [
      ...lookup("brave-origin"), "/opt/brave.com/brave-origin/brave", "/opt/brave-origin-bin/brave",
      ...["chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "brave-browser"].flatMap(lookup),
    ];
  } else if (platform === "win32") {
    const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean);
    const files = whale ? ["Naver/Naver Whale/Application/whale.exe"] :
      ["BraveSoftware/Brave-Origin/Application/brave.exe", "Microsoft/Edge/Application/msedge.exe",
        "BraveSoftware/Brave-Browser/Application/brave.exe", "Google/Chrome/Application/chrome.exe"];
    paths = files.flatMap(file => roots.map(dir => join(dir, file)));
  } else if (platform === "darwin") {
    const files = whale ? ["Whale.app/Contents/MacOS/Whale"] :
      ["Google Chrome.app/Contents/MacOS/Google Chrome", "Chromium.app/Contents/MacOS/Chromium",
        "Brave Browser.app/Contents/MacOS/Brave Browser", "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "Brave Origin.app/Contents/MacOS/Brave Origin"];
    paths = files.flatMap(file => ["/Applications/" + file, homedir() + "/Applications/" + file]);
  }
  const path = paths.find(canRun);
  if (!path && whale) throw new Error("Whale not found. Set BROWSER_EXECUTABLE to the Whale executable.");
  if (!path && platform === "linux") {
    throw new Error("No Chromium browser found. Set BROWSER_EXECUTABLE or install Chromium (Debian: apt install chromium, Ubuntu with snapd: snap install chromium).");
  }
  return path;
}

function profileFor(executable, env, home = homedir()) {
  // Confined Ubuntu Snap browsers cannot normally write to ~/.local/share.
  return env.BROWSER_PROFILE_DIR || (executable === "/snap/bin/chromium"
    ? join(home, "snap/chromium/common/ai-browser")
    : join(home, ".local/share/ai/browser"));
}

// A named attachment must never fall back to a different browser's endpoint.
function attachmentProfile(name, platform, env) {
  const folders = {
    brave: ["BraveSoftware/Brave-Origin", "BraveSoftware/Brave-Origin", "BraveSoftware/Brave-Origin"],
    "brave-browser": ["BraveSoftware/Brave-Browser", "BraveSoftware/Brave-Browser", "BraveSoftware/Brave-Browser"],
    chrome: ["Google/Chrome", "google-chrome", "Google/Chrome"],
    edge: ["Microsoft/Edge", "microsoft-edge", "Microsoft Edge"],
    whale: ["Naver/Naver Whale", "naver-whale", "Naver/Whale"],
  };
  const [win, linux, mac] = folders[name];
  if (platform === "win32" && env.LOCALAPPDATA) return join(env.LOCALAPPDATA, win, "User Data");
  if (platform === "linux") return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), linux);
  if (platform === "darwin") return join(homedir(), "Library/Application Support", mac);
}

// On a new profile Brave Origin may open its welcome page instead of a blank tab. DevTools ignores chrome://
// tabs and then waits 30 seconds for the first one. The switch skips the page, but also records the free tier
// as accepted. A profile that is thrown away always gets it, a lasting one only after the user has made that
// choice in their own Brave Origin. Other browsers ignore it.
function welcomeArgs(temporary, platform, env) {
  const skip = ["--skip-origin-startup-dialog"];
  if (temporary) return skip;
  try {
    const state = JSON.parse(readFileSync(join(attachmentProfile("brave", platform, env), "Local State"), "utf8"));
    return state.brave.origin.free_tier_accepted === true ? skip : [];
  } catch {
    return [];
  }
}

module.exports = { headlessHost, desktopBrowser, executableFor, profileFor, attachmentProfile, welcomeArgs };
