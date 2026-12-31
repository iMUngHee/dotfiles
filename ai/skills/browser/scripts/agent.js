const { spawnSync } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const { existsSync, readFileSync, writeFileSync, rmSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const { interact, print, readCommand, readReady } = require("./actions.js");
const { approvalNotice, approvalWait, approve, held } = require("./approval.js");
const drawing = require("./drawing.js");
const { attachmentProfile, executableFor, profileFor } = require("./selection.js");
const { extract, report } = require("./read.js");
const { closeHome, newTab } = require("./window.js");

const help = [
  "Chromium via agent-browser (Node 22.12+), or native Safari on macOS.",
  "node browser.js [--browser chromium|whale|safari] open URL [--temporary] [--headless] [--brief]",
  "Up to 12 temporary browsers per profile. They close after 10 idle minutes. Dedicated and attached sessions stay open.",
  "node browser.js attach brave|brave-browser|chrome|edge|whale|safari|http://127.0.0.1:PORT",
  "node browser.js fetch URL [CSS] [--html]  (isolated unless --session is given)",
  "node browser.js --session ID COMMAND  (use the ID printed on stderr)",
  "  open URL [URL ...] [--brief] | list_pages | focus PAGE | close_page PAGE | stop",
  "  brief PAGE | take_snapshot PAGE | read PAGE [CSS] [--html] [--offset N]",
  "  collect PAGE CSS [--scroll CSS] [--limit N] | read-links PAGE @eN ... [--css CSS]",
  "  read-many PAGE ... [--css CSS] | brief PAGE ...",
  "  click PAGE REF [--until TEXT | --read [CSS]] | fill PAGE REF TEXT [REF TEXT ...]",
  "  screenshot PAGE PATH | scroll PAGE down 800 | wait PAGE --text TEXT",
  "  batch PAGE  (JSON command arrays via stdin, stops on error, never retries)",
  "  Other page commands: hover, select, check, press, type, drag, mouse, frame, dialog, get, eval.",
  "Use --devtools --help for the background tab and sign-in driver. Use run URL POLICY for live control.",
].join("\n");

const hash = text => createHash("sha256").update(text).digest("hex").slice(0, 24);

async function driver(vendor, session, idleSeconds = 0) {
  const root = join(vendor, "agent-browser/node_modules/agent-browser");
  const native = await import(pathToFileURL(join(root, "scripts/native.js"))).catch(() => null);
  const host = native?.nativeTarget();
  const binary = host && native.findNativeBinary(root, host);
  if (!binary)
    throw new Error("Missing agent-browser. Run vendor.sh sync agent-browser or vendor.ps1 sync agent-browser.");
  // Project config and shell defaults must not redirect operations to another browser.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^AGENT_BROWSER_/i.test(k)));
  env.AGENT_BROWSER_IDLE_TIMEOUT_MS = String(idleSeconds * 1000);
  env.AGENT_BROWSER_TELEMETRY = "0";
  const prefix = ["--session", session, "--config", join(__dirname, "agent-browser.json"), "--json"];
  function invoke(args, input, endpoint) {
    const child = spawnSync(binary, [...prefix, ...args], {
      env: endpoint ? { ...env, AGENT_BROWSER_CDP: endpoint } : env,
      input,
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 32 * 1024 * 1024,
      encoding: "utf8",
    });
    let answer;
    try {
      answer = JSON.parse(child.stdout);
    } catch {
      // The generic error below keeps raw browser output and connection details private.
    }
    if (child.error || !answer)
      throw new Error("agent-browser did not confirm the command. Inspect the tab before retrying.");
    if (Array.isArray(answer)) return answer;
    if (child.status || !answer.success)
      throw new Error("agent-browser " + args[0] + " failed. Check the browser, permission and session.");
    return answer.data;
  }
  function batch(commands) {
    const results = invoke(["batch", "--bail", "--omit-command"], JSON.stringify(commands));
    const failed = results.findIndex(r => !r.success);
    if (failed !== -1 || results.length !== commands.length) {
      const index = failed === -1 ? results.length : failed;
      const message = results[index]?.error || "";
      const hint = /ref|selector|element/i.test(message)
        ? "Refresh brief and check the element."
        : /dialog/i.test(message)
          ? "Check the open dialog."
          : "Check list_pages and the result.";
      throw new Error(
        "Step " +
          (index + 1) +
          " (" +
          commands[index]?.[0] +
          ") failed. " +
          hint +
          " Earlier actions may have completed. Do not replay them."
      );
    }
    return results.map(r => r.result);
  }
  return { invoke, batch };
}

function endpointFor(name) {
  const dir = attachmentProfile(name, process.platform, process.env);
  const file = dir && join(dir, "DevToolsActivePort");
  const [port, path] = file && existsSync(file) ? readFileSync(file, "utf8").trim().split(/\r?\n/) : [];
  if (
    !/^\d{1,5}$/.test(port) ||
    !Number(port) ||
    Number(port) > 65535 ||
    !/^\/devtools\/browser(?:\/[a-zA-Z0-9-]+)?$/.test(path)
  ) {
    throw new Error("No running " + name + " endpoint. Check remote debugging and browser approval.");
  }
  return "ws://127.0.0.1:" + port + path;
}

async function run({
  action,
  target,
  options,
  token,
  url,
  whale,
  headless,
  temporary,
  named,
  isolated,
  readOptions,
  vendor,
}) {
  const attaching = action === "attach";
  if (attaching && (token || options.length || (!named && !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(target)))) {
    throw new Error("Use attach with a browser name or a loopback debugging endpoint.");
  }
  const resume = token?.match(/^(ab-[a-f0-9]{24})\.([a-f0-9-]{36})$/);
  if (token && !resume) throw new Error("Invalid browser session.");
  if (action === "fetch") readOptions(options);
  const urls = [];
  if (action === "open") {
    for (const arg of [target, ...options]) {
      if (arg === "--brief" || arg === "--show" || (!resume && ["--temporary", "--headless"].includes(arg))) continue;
      const u = URL.canParse(arg) && new URL(arg);
      if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password || urls.length === 10)
        throw new Error("Use 1 to 10 HTTP(S) URLs.");
      urls.push(u.href);
    }
  }
  const exe = resume || attaching ? undefined : executableFor(process.platform, process.env, whale);
  const profile = resolve(profileFor(exe, process.env)) + (whale ? "-whale" : "");
  const base = resolve(profileFor(undefined, process.env));
  const key = attaching ? target : profile;
  const session = resume?.[1] || temporary?.session || "ab-" + hash(base + "|" + key);
  const owner = resume?.[2] || temporary?.owner || randomUUID();
  const record = base + "." + session + ".json";
  const { withOwnerLock } = await import("../../../lib/owner-lock.mjs");
  return withOwnerLock(
    record + ".lock",
    "browser " + action,
    async () => {
      const saved = existsSync(record) ? JSON.parse(readFileSync(record, "utf8")) : null;
      // Each command can change the running daemon's timeout.
      const { invoke, batch } = await driver(vendor, session, temporary?.seconds ?? saved?.idleSeconds);
      const info = () => invoke(["session", "info"]);
      const status = info();
      let state = status.active && saved?.pid === status.pid ? saved : null;
      if (!state && status.active) throw new Error("Unrecognized daemon. Refusing to use an untracked browser.");
      if (resume && !state?.owners.includes(hash(owner))) throw new Error("Session expired. Attach or open again.");
      if (!resume && state && action === "open" && headless !== state.headless) {
        throw new Error(
          "The dedicated profile is already running in a different display mode. Use --temporary for a separate window."
        );
      }
      const stop = () => {
        try {
          if (state?.gate && held(state.holder)) closeHome(invoke);
        } catch {
          // A start page that stays explains itself. Ending the connection matters more.
        }
        invoke(["close"]);
        rmSync(record, { force: true });
      };
      if (action === "stop") {
        if (target !== undefined) throw new Error("Use --session ID stop.");
        return stop();
      }
      const name = named ? target : state?.name;
      const endpoint = name ? endpointFor(name) : attaching ? url.origin : undefined;
      const lost = state?.holder && !held(state.holder);
      if (state && endpoint && (lost || state.endpoint !== hash(endpoint))) {
        if (resume) throw new Error((lost ? "Browser connection ended" : "Browser changed") + ". Attach again.");
        stop();
        state = null;
      }
      if (!state && action === "list_pages") throw new Error("No running browser. Use open URL or attach first.");
      const save = () => writeFileSync(record, JSON.stringify(state), { mode: 0o600 });
      const fresh = !state;
      try {
        if (fresh) {
          const launch = attaching
            ? []
            : [
                ...(exe ? ["--executable-path", exe] : []),
                ...(headless ? [] : ["--headed"]),
                ...(temporary ? [] : ["--profile", profile]),
              ];
          if (named) console.error(approvalNotice);
          const { address, holder } = named ? await approve(endpoint) : { address: endpoint };
          invoke([...launch, "tab", "list"], undefined, address);
          // Pin only after attachment. Pinning the first connect creates an unwanted blank tab.
          invoke(["--pin-tab", "tab", "list"]);
          const current = info();
          if (!current.active || !current.pid) throw new Error("Browser startup was not confirmed.");
          state = {
            pid: current.pid,
            idleSeconds: temporary?.seconds,
            name,
            endpoint: endpoint && hash(endpoint),
            holder,
            gate: holder && address.replace("ws:", "http:"),
            owners: [],
            tabs: {},
            // The caller's display says nothing about a browser that was already running.
            headless: !attaching && headless,
          };
        }
        if (!resume) {
          state.owners.push(hash(owner));
          save();
        }
        if (!isolated && !resume) console.error("Continue with --session " + session + "." + owner + " list_pages");
        const remember = page => {
          state.tabs[page.tabId] = { target: page.targetId, owner: hash(owner) };
          save();
        };
        const tabs = () => invoke(["tab", "list"]).tabs;
        if (attaching || action === "list_pages") {
          for (const tab of tabs()) {
            const u = URL.canParse(tab.url) && new URL(tab.url);
            if (u && /^https?:$/.test(u.protocol))
              console.log(tab.tabId + (tab.active ? " * " : " ") + u.origin + u.pathname);
          }
          return;
        }
        const own = tab => state.tabs[tab.tabId]?.target === tab.targetId;
        // A tab of the user's must not believe that it has the focus, so only the agent's own come here.
        function keepDrawing(tab) {
          if (state.headless) return;
          drawing.keepDrawing(invoke, tab, (state.silent ??= []));
          save();
        }
        function select(tab) {
          invoke(["tab", tab.targetId]);
          keepDrawing(tab);
        }
        async function blank() {
          // Only a personal browser has a window of the user's to stay out of.
          if (state.gate) return newTab(state.gate, invoke, tabs, select);
          const page = invoke(["tab", "new", "about:blank"]);
          keepDrawing(page);
          return page;
        }
        function navigate(address) {
          // Start observing the new target before the page sends its first fetch.
          batch([
            ["network", "requests", "--type", "xhr,fetch"],
            ["open", address],
          ]);
        }
        if (action === "fetch") {
          const { selector, html } = readOptions(options);
          const page = await blank();
          try {
            navigate(url.href);
            return report(readReady(batch, readCommand(selector, html)));
          } finally {
            if (!isolated) invoke(["tab", "close", page.targetId]);
          }
        }
        async function open(address, selector) {
          const page = await blank();
          remember(page);
          console.log("Page " + page.tabId);
          navigate(address);
          if (selector) return report(readReady(batch, readCommand(selector, false)), 0);
          const status = ["eval", "(" + extract + ")('body',false,'status')"];
          const snapshot = ["snapshot", ...(options.includes("--brief") ? ["-i"] : [])];
          let [check, view] = batch([status, snapshot]);
          const deadline = Date.now() + 3000;
          while (check.result.empty && Date.now() < deadline) {
            [, check, view] = batch([["wait", "150"], status, snapshot]);
          }
          if (check.result.code !== 0) return report(check.result);
          if (check.result.empty) console.error("Page still empty. Inspect the same tab again.");
          print(view);
        }
        if (action === "open") {
          for (const address of urls) await open(address);
          return;
        }
        if (action === "read-many" || (action === "brief" && options[0]?.startsWith("t"))) {
          const selector = options.at(-2) === "--css" ? options.splice(-2)[1] : "body";
          const pages = [target, ...options];
          const current = tabs();
          if (
            pages.length > 10 ||
            new Set(pages).size !== pages.length ||
            pages.some(id => !current.some(tab => tab.tabId === id))
          )
            throw new Error("Use 1 to 10 distinct current tabs.");
          for (const id of pages) {
            const tab = current.find(tab => tab.tabId === id);
            invoke(["tab", id]);
            if (own(tab)) keepDrawing(tab);
            console.log("Page " + id);
            if (action === "brief") print(batch([["snapshot", "-i"]])[0]);
            else report(readReady(batch, readCommand(selector, false)), 0);
          }
          return;
        }
        const page = tabs().find(tab => tab.tabId === target);
        if (!page) throw new Error("Unknown tab. Use list_pages.");
        if (action === "close_page") {
          const owned = state.tabs[target];
          if (owned?.target !== page.targetId || owned.owner !== hash(owner))
            throw new Error("Protected tab. Only close a tab you opened.");
          invoke(["tab", "close", page.targetId]);
          delete state.tabs[target];
          save();
          return;
        }
        if (!page.active || action === "focus") {
          if (options.some(s => /^@e\d+$/.test(s)) && !page.active)
            throw new Error("Tab changed. Refresh brief before using refs.");
          invoke(["tab", page.targetId]);
        }
        if (own(page)) keepDrawing(page);
        if (action === "focus") return;
        if (action === "read-links") {
          const selector = options.at(-2) === "--css" ? options.splice(-2)[1] : "body";
          if (
            !options.length ||
            options.length > 10 ||
            new Set(options).size !== options.length ||
            options.some(s => !/^@e\d+$/.test(s))
          )
            throw new Error(help);
          const links = batch(options.map(ref => ["get", "attr", ref, "href"])).map(({ value }) => {
            const u = value && URL.canParse(value, page.url) && new URL(value, page.url);
            if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password)
              throw new Error("Invalid link. Refresh brief.");
            return u.href;
          });
          for (const [index, address] of links.entries()) {
            console.log(options[index]);
            await open(address, selector);
          }
          return;
        }
        return interact(action, options, batch, readOptions);
      } catch (error) {
        if (fresh && !state && !isolated) {
          try {
            invoke(["close"]);
          } catch {
            // Startup can fail before a daemon exists. Preserve the original error.
          }
        }
        throw error;
      } finally {
        if (isolated) stop();
      }
    },
    // Outlasts the approval, so a second client joins the connection another one is waiting for.
    { retries: (approvalWait + 10000) / 50, retryMs: 50 }
  );
}

async function daemonPid(vendor, session, seconds) {
  const { invoke } = await driver(vendor, session, seconds);
  const info = invoke(["session", "info"]);
  return info.active && info.pid;
}

module.exports = { daemonPid, driver, help, run };
