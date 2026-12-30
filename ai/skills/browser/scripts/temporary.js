const { randomBytes, randomUUID } = require("node:crypto");
const { existsSync, readFileSync, renameSync, rmSync, writeFileSync } = require("node:fs");
const { uptime } = require("node:os");
const { resolve } = require("node:path");
const { daemonPid } = require("./agent.js");
const { client, vendor } = require("./devtools.js");
const { profileFor } = require("./selection.js");

// Median Linux PSS including children on a local page: 276 MiB native, 324 MiB DevTools (~4 GB for 12).
const limit = 12;
const base = resolve(profileFor(undefined, process.env));

function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    // Not only ESRCH: on EPERM another user's process has taken over the number.
    return false;
  }
}

// The list only counts browsers, and each one expires by itself. A record that
// cannot be read is dropped, because refusing would block every later launch.
function recorded(file) {
  try {
    const entries = JSON.parse(readFileSync(file, "utf8"));
    const boot = Date.now() - uptime() * 1000;
    return entries.filter(({ token, seconds, reserved }) => reserved > boot &&
      /^(?:ab-[a-f0-9]{24}\.|whale-)?[a-f0-9-]{36}$/.test(token) &&
      Number.isInteger(seconds) && seconds >= 1 && seconds <= 600);
  } catch {
    return [];
  }
}

async function active(entry) {
  const { token, pid, seconds } = entry;
  if (alive(pid)) return true;
  const native = token.startsWith("ab-");
  const session = native ? token.split(".")[0] : token.replace(/^whale-/, "");
  const profile = token.startsWith("whale-") ? base + "-whale" : base;
  const record = profile + "." + session + (native ? ".json" : ".tabs.json");
  const lock = native ? record + ".lock" : profile + "." + session + ".lock";
  const interrupted = existsSync(lock);
  if (interrupted) {
    const { inspectOwnerLock, reclaimOwnerLock } = await import("../../../lib/owner-lock.mjs");
    const observed = await inspectOwnerLock(lock);
    if (observed.state !== "missing" && !(await reclaimOwnerLock(lock, observed))) return true;
  }
  if (native) {
    // "session info" resets the idle timer. Only query if a killed launcher
    // left the record incomplete. Cache the PID so later checks stay passive.
    let saved;
    try {
      saved = JSON.parse(readFileSync(record, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    }
    if (saved?.pid) {
      if (alive(saved.pid)) return true;
    } else if (interrupted) {
      const orphan = await daemonPid(vendor, session, seconds);
      if (orphan) {
        entry.pid = orphan;
        return true;
      }
    }
  } else {
    // A daemon that does not answer may still hold a browser. Count it.
    const status = await client(session).then(daemon => daemon.status()).catch(() => "unknown");
    if (status) return true;
  }
  rmSync(record, { force: true });
  return false;
}

async function reserveTemporary(devtools, whale) {
  const seconds = Number(process.env.BROWSER_TEMPORARY_IDLE_SECONDS ?? 600);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 600)
    throw new Error("Use 1 to 600 for BROWSER_TEMPORARY_IDLE_SECONDS.");
  const { withOwnerLock } = await import("../../../lib/owner-lock.mjs");
  const file = base + ".temporary.json";
  return withOwnerLock(file + ".lock", "reserve temporary browser", async () => {
    const live = [];
    for (const entry of recorded(file)) {
      if (await active(entry)) live.push(entry);
    }
    function save() {
      writeFileSync(file + ".new", JSON.stringify(live), { mode: 0o600 });
      renameSync(file + ".new", file);
    }
    if (live.length >= limit) {
      save();
      const stops = live.map(({ token }) => "  --session " + token + " stop");
      throw new Error(["Temporary browser limit reached. Stop only a session you own:", ...stops].join("\n"));
    }
    const owner = randomUUID();
    const session = devtools ? randomUUID() : "ab-" + randomBytes(12).toString("hex");
    const token = devtools ? (whale ? "whale-" : "") + session : session + "." + owner;
    live.push({ token, pid: process.pid, seconds, reserved: Date.now() });
    save();
    return { session, owner, seconds };
  });
}

module.exports = { reserveTemporary };
