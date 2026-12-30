#!/usr/bin/env node
// Batch reads own a disposable browser. Interactive reads leave a named CLI session.
const { execFileSync } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const { existsSync, readFileSync, writeFileSync, rmSync } = require("node:fs");
const { homedir } = require("node:os");
const { join, resolve } = require("node:path");
const { approvalNotice, approvalWait } = require("./scripts/approval.js");
const { vendor, devtools, client } = require("./scripts/devtools.js");
const { chunk, read, report } = require("./scripts/read.js");
const { group, overview, locationFor } = require("./scripts/tabs.js");
const { desktopBrowser, executableFor, headlessHost, profileFor, attachmentProfile } = require("./scripts/selection.js");

const usage = [
  "Usage: node browser.js [--browser safari|whale|chromium] open URL [--headless] [--temporary] [--brief]",
  "       node browser.js attach brave|brave-browser|whale|chrome|edge|safari | attach http://127.0.0.1:PORT",
  "       node browser.js list_pages | --session ID COMMAND",
  "Session:  open URL [URL ...] --brief [--match TEXT] [--limit N] [--show]",
  "          brief PAGE ... [--match TEXT] [--limit N] | read-many PAGE ... [--css CSS]",
  "          read-links PAGE UID [UID ...] [--css CSS]    Open links in new tabs without clicking",
  "          click-read PAGE UID [PAGE UID ...] [--css CSS] | click PAGE UID --read [CSS]",
  "          click PAGE UID --until TEXT    Click once and wait for new visible text",
  "          login buymeacoffee --allow-naver-mail    Read the requested Naver email from stdin",
  "       node browser.js fetch URL [CSS] [--html]   Read once in isolation",
  "       node browser.js --session ID fetch URL [CSS] [--html]   Read in a new background tab, then close it",
  "       node browser.js run URL POLICY.js [--headless] [--screen] [--seconds 30] [--limit 100]",
  "       node browser.js status ID | halt ID     Inspect or stop an isolated live run",
  "",
  "Tabs:     list_pages | open URL | back PAGE | close_page PAGE | stop",
  "Inspect:  take_snapshot PAGE | screenshot PAGE PATH | read PAGE [CSS] [--html]",
  "          Append --offset N to continue read or take_snapshot after 20,000 characters.",
  "Interact: click PAGE UID|X,Y | hover PAGE UID | press_key PAGE KEY",
  "          fill PAGE UID TEXT [UID TEXT ...]    Fill distinct fields on one page",
  "          type PAGE TEXT    Insert at the current caret without submitting",
  "          drag PAGE FROM_UID TO_UID | drag PAGE X,Y X,Y ... (viewport CSS pixels)",
  "          upload PAGE UID FILE | dialog PAGE accept [TEXT] | dialog PAGE dismiss",
  "          Append --until TEXT to dialog or read to wait for a visible result.",
  "          read PAGE [CSS] --until-gone TEXT    Wait for progress text to disappear",
  "Inputs report visible changes. Use brief or take_snapshot for the current page.",
  "Use the session from open or list_pages, then the latest page and element IDs.",
  "Enter credentials in the browser. Use --temporary for a separate profile.",
  "Default: reuse a dedicated profile. Linux without a display runs headless.",
  "Safari (macOS, personal tabs): open, list_pages, take_snapshot, read, click, fill.",
  "Up to 12 temporary browsers per profile. They close after 10 idle minutes. Dedicated and attached sessions stay open.",
  "Use --session ID stop to close a launched browser or disconnect from an attached browser.",
  "Use focus PAGE to bring a tab forward.",
  "Open/read/fetch exit: 0 success, 1 error, 10 sign-in required, 11 verification required.",
].join("\n");

function readOptions(options) {
  const html = options.at(-1) === "--html";
  const selectors = html ? options.slice(0, -1) : options;
  if (selectors.length > 1 || selectors[0]?.startsWith("--")) throw new Error(usage);
  return { selector: selectors[0] || "body", html, scoped: !!selectors[0] };
}

async function main(args) {
  const compatibility = args[0] === "--devtools";
  if (compatibility) args.shift();
  if (!compatibility && args[0] === "--help") return console.log(require("./scripts/agent.js").help);
  if (args[0] === "--help") return console.log(usage);
  const requested = args[0] === "--browser" ? args.splice(0, 2)[1] : undefined;
  const resume = args[0] === "--session";
  const token = resume ? args.splice(0, 2)[1] : undefined;
  const [action, target, ...options] = args;
  if (!resume && args.includes("--session")) throw new Error("Place --session ID before the command.");
  const attach = action === "attach";
  const safariAttach = attach && target === "safari";
  const named = attach && ["brave","brave-browser","whale","chrome","edge"].includes(target);
  const attached = token?.match(/^(brave-browser|brave|whale|chrome|edge)-([a-f0-9]{24})\.([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/);
  const name = named ? target : attached?.[1];
  const label = name === "brave" ? "Brave" : name;
  const reconnect = label + " disconnected. Use attach " + name + " to reconnect.";
  const inspect = { brave: "brave://inspect/#remote-debugging", edge: "edge://inspect", chrome: "chrome://inspect/#remote-debugging" }[name];
  const hint = inspect ? "Check " + inspect + " and connection approval." :
    "Check whether this browser supports remote debugging and has approved the connection.";
  const batch = action === "fetch";
  const opening = action === "open";
  const live = action === "run";
  if (action === "status" || action === "halt") {
    if (resume || requested || options.length) throw new Error(usage);
    return require("./scripts/live.js").control(action, target);
  }
  if (requested !== undefined && (resume || attach || !["safari", "whale", "chromium"].includes(requested))) throw new Error(usage);
  const url = (opening || attach || batch || live) && URL.canParse(target) && new URL(target);
  if (!named && !safariAttach && (opening || attach || batch || live) && (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password)) throw new Error(usage);
  const isolated = batch && !resume;
  const headless = isolated || options.includes("--headless") ||
    headlessHost(process.platform, process.env);
  const disposable = isolated || (opening && !resume && options.includes("--temporary"));
  let browser = requested || (safariAttach || token === "safari" ? "safari" : !name && token?.startsWith("whale-") ? "whale" : "chromium");
  if (!requested && !resume && !attach && !process.env.BROWSER_EXECUTABLE && !disposable && !headless &&
      (opening || action === "list_pages")) {
    browser = desktopBrowser(process.platform);
  }
  if (browser === "safari") {
    if (disposable || options.includes("--headless")) throw new Error("Safari needs a visible Mac desktop. Use Chromium for isolated or headless work.");
    if (action === "stop") throw new Error("The personal Safari window stays open. There is no driver to stop.");
    if (!safariAttach && !["open", "list_pages", "take_snapshot", "read", "click", "fill"].includes(action)) {
      throw new Error("Safari supports open, list_pages, take_snapshot, read, click and fill.");
    }
    if (opening ? options.some(v => v !== "--brief") : safariAttach ? options.length : action === "list_pages" ? target !== undefined :
        !resume || !/^\d+\.\d+$/.test(target)) throw new Error(usage);
    if (action === "read") readOptions(options);
    if (action === "take_snapshot" && options.length || action === "click" && options.length !== 1 ||
        action === "fill" && options.length !== 2) throw new Error(usage);
    if (process.platform !== "darwin") throw new Error("Safari control requires macOS. Run this command on the Mac.");
    try {
      const result = execFileSync("/usr/bin/osascript", ["-l", "JavaScript", join(__dirname, "scripts/safari.js"),
        action, ...(opening ? [url.href] : args.slice(1))], { encoding: "utf8", stdio: "pipe", timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
      process.stdout.write(result);
      if (opening || safariAttach || action === "list_pages") console.error("Use --session safari take_snapshot WINDOW.TAB");
      return;
    } catch (error) {
      if (/Safari is not running/.test(error.stderr)) throw new Error("Safari is not running. Open it before attaching.");
      if (/snapshot|tab changed/i.test(error.stderr)) throw new Error("Safari page changed. Refresh list_pages and take_snapshot.");
      throw new Error("Safari command failed. Check macOS Automation permission and Safari's Allow JavaScript from Apple Events setting. Verify the tab before retrying.");
    }
  }
  const whale = browser === "whale";
  if (live) {
    if (resume) throw new Error("Live runs use a new isolated browser. Omit --session.");
    return require("./scripts/live.js").run(url, options, { whale, headless, vendor });
  }
  const temporary = disposable ? await require("./scripts/temporary.js").reserveTemporary(compatibility, whale) : null;
  if (!compatibility && (token?.startsWith("ab-") || !resume && (opening || batch || attach || action === "list_pages"))) {
    return require("./scripts/agent.js").run({ action, target, options, token, url, whale, headless,
      temporary, named, isolated, readOptions, vendor });
  }
  // Each attachment owns its tabs while sharing the approved daemon for that browser.
  const owner = named ? randomUUID() : attached?.[3];
  const id = attached?.[2] ?? (whale ? token?.slice(6) : token);
  if (token?.startsWith("brave-") && !attached) {
    throw new Error("Use attach brave to get a new session. Earlier tabs stay protected.");
  }
  const executable = name || attach || id?.includes("-") ? undefined : executableFor(process.platform, process.env, whale);
  const base = resolve(profileFor(temporary ? undefined : executable, process.env));
  const profile = whale ? base + "-whale" : base;
  const key = name === "brave" ? "brave-origin" : name;
  const shared = createHash("sha256").update(name ? profile + ":" + key : profile).digest("hex").slice(0, 24);
  const extraction = batch ? readOptions(options) : undefined;
  if (resume && (!/^(?:[a-f0-9]{24}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(id) || attach)) {
    throw new Error("Invalid browser session. Use the entire ID printed after --session.");
  }
  const session = name ? shared : id?.includes("-") ? id : attach ? randomUUID() : temporary?.session ?? shared;
  const run = (...params) => devtools(session, ...params);
  const { withOwnerLock } = await import("../../lib/owner-lock.mjs");
  // Login uses its own background tabs. Never hold the navigation lock while waiting for email.
  const signingIn = resume && action === "login";
  const lock = profile + "." + session + (signingIn ? ".login.lock" : ".lock");
  return withOwnerLock(lock, "browser " + action, async () => {
    const daemon = await client(session);
    let status = session === shared || resume ? await daemon.status() : "";
    let running = status.includes("daemon is running");
    const personalTabs = name || attach || session !== shared && !isolated;
    const record = profile + "." + session + ".tabs.json";
    const epoch = () => createHash("sha256").update(status).digest("hex");
    // DevTools reuses page numbers after restarting. Bind commands to the daemon lifetime.
    const handle = () => name ? name + "-" + epoch().slice(0, 24) + "." + owner :
      (whale ? "whale-" : "") + (session === shared ? epoch().slice(0, 24) : session);
    if ((resume || !opening && !batch && !attach) && !running) {
      throw new Error(name ? reconnect : "Session expired or stopped. Use open URL to start again.");
    }
    if (resume && token !== handle()) {
      throw new Error(name ? reconnect : "Browser restarted. Use list_pages to locate the intended tab.");
    }
    const saved = personalTabs && running && existsSync(record) ? JSON.parse(readFileSync(record, "utf8")) : null;
    let personal, endpoint, debugPort;
    if (name && action !== "stop") {
      personal = attachmentProfile(name, process.platform, process.env);
      const port = personal && join(personal, "DevToolsActivePort");
      if (port && existsSync(port)) {
        const info = readFileSync(port);
        endpoint = createHash("sha256").update(info).digest("hex");
        debugPort = info.toString().match(/^(\d+)\r?\n/)?.[1];
      }
      // The daemon outlives the browser and would silently reconnect on the next tab command.
      if (!endpoint || running && (saved?.epoch !== epoch() || saved.endpoint !== endpoint)) {
        if (!signingIn) {
          if (running) await run("stop");
          rmSync(record, { force: true });
          running = false;
        }
        if (resume) throw new Error(reconnect);
        if (!endpoint) throw new Error("No running " + label + " endpoint found. " + hint);
      }
    }
    if (signingIn) {
      if (target !== "buymeacoffee" || options.length !== 1 || options[0] !== "--allow-naver-mail" || process.stdin.isTTY) {
        throw new Error("With explicit permission use login buymeacoffee --allow-naver-mail and the Naver email on stdin.");
      }
      const { signIn } = require("./scripts/signin.js");
      const address = readFileSync(0, "utf8").trim();
      const page = await signIn(daemon, address);
      console.log("Signed in to Buy Me a Coffee. Page " + page);
      return;
    }
    const current = running && saved?.epoch === epoch() ? saved : null;
    const owners = new Map(current?.owners);
    const ownerKey = name ? createHash("sha256").update(owner).digest("hex") : "session";
    function saveOwned() {
      writeFileSync(record, JSON.stringify({ epoch: epoch(), endpoint, owners: [...owners] }), { mode: 0o600 });
    }
    function remember(page) {
      if (!personalTabs || !Number.isSafeInteger(page) || owners.has(page)) return;
      owners.set(page, ownerKey);
      saveOwned();
    }
    const listPages = async timeout => {
      let result;
      try {
        result = await daemon.call("list_pages", {}, { timeout });
      } catch (error) {
        if (!name) throw error;
        // Brave can leave DevToolsActivePort behind even after a normal exit.
        if (running) await run("stop");
        rmSync(record, { force: true });
        throw new Error(running ? reconnect : "Could not attach. " + hint);
      }
      // With only browser-internal tabs DevTools omits the pages field.
      const { pages = [] } = result;
      for (const page of pages) {
        const url = new URL(page.url);
        const location = /^https?:$/.test(url.protocol) ? (personalTabs && owners.get(page.id) !== ownerKey ?
          url.origin : locationFor(page.url)) : url.protocol;
        console.log(page.id, location);
      }
      console.error("Use --session " + handle() + (pages.length ? " take_snapshot PAGE" : " open URL"));
    };
    if (resume && (["brief", "read-many", "read-links", "click-read"].includes(action) ||
        opening && (options.includes("--brief") || options.some(v => URL.canParse(v))) ||
        action === "click" && options[1] === "--read")) {
      let targets = args.slice(1);
      if (action === "click") {
        if (options.length > 3) throw new Error(usage);
        targets = [target, options[0], ...(options[2] ? ["--css", options[2]] : [])];
      }
      return group(action, targets, daemon, remember);
    }
    if (!opening && !batch && !attach) {
      let expected, untilGone;
      if (action === "read" && options.at(-2) === "--until-gone") {
        untilGone = options.pop().trim();
        options.pop();
        if (!untilGone) throw new Error("Supply visible text for --until-gone.");
      }
      if (["read","dialog"].includes(action) && options.at(-2) === "--until") {
        if (untilGone) throw new Error("Choose --until or --until-gone.");
        expected = options.pop();
        options.pop();
        if (!expected.trim()) throw new Error("Supply visible text for --until.");
      }
      let offset = 0;
      if (["read", "take_snapshot"].includes(action) && options.at(-2) === "--offset") {
        if (!/^\d+$/.test(options.at(-1)) || !Number.isSafeInteger(Number(options.at(-1)))) throw new Error(usage);
        offset = Number(options.pop());
        options.pop();
      }
      const count = { list_pages: 0, stop: 0, take_snapshot: 1, close_page: 1, focus: 1, back: 1, screenshot: 2,
        click: 2, hover: 2, type: 2, press_key: 2, upload: 3, dialog: 2 };
      const until = action === "click" && options[1] === "--until";
      if (until) {
        if (options.length !== 3 || !options[2].trim() || !/^\d+_\d+$/.test(options[0])) throw new Error(usage);
      } else if (action === "dialog" && options[0] === "accept") {
        if (options.length > 2) throw new Error(usage);
      } else if (action === "drag") {
        if (options.length < 2) throw new Error(usage);
      } else if (action === "fill") {
        const fields = options.filter((_, i) => i % 2 === 0);
        if (!fields.length || options.length % 2 || fields.some(uid => !/^\d+_\d+$/.test(uid)) ||
            new Set(fields).size !== fields.length) throw new Error("Supply distinct UID TEXT pairs for fill.");
      } else if (action === "read" ? !target : options.length + Number(target !== undefined) !== count[action]) throw new Error(usage);
      if (target !== undefined && (!/^\d+$/.test(target) || !Number.isSafeInteger(Number(target)))) throw new Error(usage);
      if (["upload", "hover"].includes(action) && !/^\d+_\d+$/.test(options[0])) throw new Error(usage);
      if (!resume && target) throw new Error("Use list_pages and pass --session ID before this action.");
      if (action === "stop") {
        await run("stop");
        if (personalTabs) rmSync(record, { force: true });
        return;
      }
      if (action === "list_pages") return listPages();
      if (action === "close_page" && personalTabs && owners.get(Number(target)) !== ownerKey) {
        throw new Error("Protected tab. This tab was not opened by this session.");
      }
      if (action === "close_page") {
        await daemon.call("close_page", { pageId: Number(target) });
        if (owners.delete(Number(target))) saveOwned();
        return;
      }
      if (action === "focus") {
        await daemon.call("select_page", { pageId: Number(target), bringToFront: true });
        return;
      }
      if (action === "read") {
        const selection = readOptions(options);
        if (untilGone && selection.html) throw new Error("Use --until-gone with a text read.");
        if (expected && !selection.scoped) {
          await daemon.call("wait_for", {pageId: Number(target), text: [expected], visible: true, timeout: 8000});
        }
        return read(daemon, Number(target), selection, offset, { untilGone, until: selection.scoped && expected });
      }
      // Fill pairs have already been validated. Their values and typed text are literal.
      if (!target || !["fill", "type"].includes(action) &&
          options.some((arg,i) => arg.startsWith("--") && !(until && i === 1))) throw new Error(usage);
      if (action === "back") {
        const result = await daemon.call("navigate_page", { pageId: Number(target), type: "back" });
        if (!result.message?.startsWith("Successfully navigated back")) throw new Error("Back navigation unconfirmed. Check this tab.");
        return;
      }
      if (action === "take_snapshot") return process.stdout.write(chunk(await daemon.call(action, { pageId: Number(target) }, { textOnly: true }), offset));
      let headless = status.includes('"--headless"');
      if (action === "screenshot" && !headless) {
        // Attached daemons lack launch flags. Only trust the connected browser's
        // version endpoint, never page-controlled values, to permit a focus change.
        debugPort ??= status.match(/"--browser-?url(?:","|=)http:\/\/127\.0\.0\.1:(\d+)\/?"/i)?.[1];
        if (debugPort) {
          const version = await fetch("http://127.0.0.1:" + debugPort + "/json/version", {
            redirect: "error", signal: AbortSignal.timeout(1000),
          }).then(response => response.ok ? response.json() : null).catch(() => null);
          headless = /\bHeadlessChrome\//.test(version?.["User-Agent"]);
        }
      }
      return require("./scripts/input.js").input(action, Number(target), options, daemon, remember, { expected, headless });
    }

    if (attach && (options.length || !named && !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(target))) throw new Error("Use a browser name or a loopback debugging endpoint at http://127.0.0.1:PORT.");
    if (opening && options.some(arg => resume ? arg !== "--show" : !["--headless", "--temporary", "--brief"].includes(arg))) throw new Error(usage);

    if (running && !resume && !attach && status.includes('"--headless"') !== headless) {
      const current = headless ? "visible" : "headless";
      throw new Error("The dedicated browser is already " + current + ". Use list_pages to continue or --temporary to open a separate window.");
    }

    let keep = running;
    try {
      if (!running) {
        const start = ["start", "--no-usage-statistics", "--no-performance-crux", "--no-file-navigations"];
        if (!batch) start.push("--experimentalVision");
        if (named) {
          start.push("--autoConnect", "--userDataDir", personal);
        } else if (attach) {
          start.push("--browserUrl", url.origin);
        } else {
          if (temporary) {
            // Brave records the startup choice in the profile. Only disposable profiles may skip it.
            start.push("--isolated", "--idleTimeout", temporary.seconds + "s",
              "--chromeArg=--disable-component-update", "--chromeArg=--skip-origin-startup-dialog");
          } else start.push("--userDataDir", profile);
          start.push(headless ? "--headless" : "--no-headless");
          if (headless) start.push("--chromeArg=--window-size=1440,900");
          if (executable) start.push("--executablePath", executable);
        }
        if (process.platform === "win32" && start.some(arg => /[\\/]brave\.exe$/i.test(arg))) {
          // Simultaneous cold launches of Brave Origin can hang on the first page command.
          // Initialize the first tab under the lock, then navigate independently.
          await withOwnerLock(join(homedir(), ".local/share/ai/browser.brave.lock"), "launch Brave", async () => {
            for (let attempt = 0; ; attempt++) {
              await run(...start);
              try {
                await daemon.call("list_pages", {}, { timeout: 8000 });
                break;
              } catch {
                if (!temporary || attempt > 0) throw new Error("Brave did not initialize. Check the browser window or set BROWSER_EXECUTABLE.");
                console.error("Brave did not initialize. Retrying the empty temporary browser once.");
                await run("stop");
              }
            }
          }, { retries: 600, retryMs: 50 });
        } else {
          try { await run(...start); }
          catch (error) {
            if (!named) throw error;
            throw new Error(label + " did not connect. " + hint);
          }
        }
        if (session === shared || personalTabs) status = await daemon.status();
      }
      if (attach) {
        const asking = named && !running;
        if (asking) {
          saveOwned();
          console.error(approvalNotice);
        }
        await listPages(asking ? approvalWait : undefined);
        keep = true;
        return;
      }
      const background = resume && (batch || Boolean(personalTabs)) && !options.includes("--show");
      const existing = batch && resume ? (await daemon.call("list_pages", {})).pages ?? [] : [];
      const { pages } = await daemon.call("new_page", { url: url.href, background, timeout: 15000 });
      const page = pages?.find(item => item.selected)?.id;
      if (!page || existing.some(item => item.id === page)) throw new Error("Navigation failed. Check the URL and browser.");
      if (batch) {
        try {
          await read(daemon, page, extraction);
        } finally {
          if (resume) {
            try { await daemon.call("close_page", { pageId: page }); }
            catch {
              remember(page);
              console.error("Could not close the temporary tab. Check page " + page + " with list_pages.");
              process.exitCode ||= 1;
            }
          }
        }
        return;
      }
      remember(page);
      console.error("Continue with --session " + handle() + " take_snapshot " + page);
      keep = true;
      const result = await overview(daemon, page, options.includes("--brief") && { limit: 80 });
      if (result.code !== 0) return report(result);
      if (options.includes("--brief")) return console.log(require("node:util").stripVTControlCharacters(result.value));
      process.stdout.write(chunk(await daemon.call("take_snapshot", { pageId: page }, { textOnly: true })));
    } finally {
      if (!keep) await run("stop");
    }
    // Outlasts the approval, so a second client joins the connection another one is waiting for.
  }, { retries: signingIn ? 0 : (approvalWait + 10000) / 50, retryMs: 50 });
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
