import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { executableFor, headlessHost, desktopBrowser, profileFor, attachmentProfile, welcomeArgs } from "../scripts/selection.js";

const script = fileURLToPath(new URL("../browser.js", import.meta.url));

function fakeDaemon(bin) {
  const dir = join(bin, "../daemon");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(bin, "../utils"), { recursive: true });
  writeFileSync(join(bin, "../utils/logger.js"), "exports.redactDaemonArgsForLogging = args => args;");
  writeFileSync(join(dir, "client.js"), `
    const fs = require("node:fs");
    exports.sendCommand = ({ method, tool, args }, id) => {
      const data = value => ({success:true, result:JSON.stringify(value)});
      if (method === "status") {
        if (fs.existsSync("busy")) throw new Error("timeout");
        const whale = fs.existsSync("start") && JSON.parse(fs.readFileSync("start")).id === id;
        if (!whale && !fs.existsSync("args")) throw new Error("Daemon is not running.");
        return data({pid:10, socketPath:"local", version:"test", args:[],
          startDate:fs.existsSync("starts") ? fs.readFileSync("starts","utf8") : "now"});
      }
      if (tool === "new_page") {
        fs.writeFileSync("tab", "3");
        // The new tab closed at once and the user's own tab is selected instead.
        if (fs.existsSync("stolen")) return data({structuredContent:{pages:[{id:2, selected:true, url:"https://example.org/personal"}]}});
        return data({structuredContent:{pages:[{id:3, selected:true, url:"about:blank"}]}});
      }
      if (tool === "navigate_page") {
        fs.writeFileSync("navigated", JSON.stringify(args));
        if (args.url.endsWith("/dialog")) return data({isError:true, structuredContent:{dialog:{type:"alert", message:"Hello"}}});
        const interrupted = {
          "/redirect": "Execution context was destroyed, most likely because of a navigation.",
          "/redirect-listeners": "Protocol error (DOMDebugger.getEventListeners): Cannot find context with specified id",
          "/redirect-target": "Protocol error (DOMDebugger.getEventListeners): Inspected target navigated or closed",
        }[new URL(args.url).pathname];
        if (interrupted) return data({isError:true, content:[{type:"text", text:interrupted}]});
        if (args.url.endsWith("/slow")) throw new Error("Timeout waiting for daemon response after 25s. Increase --rpc-timeout to wait longer.");
        if (args.url.endsWith("/broken")) return data({isError:true, content:[{type:"text", text:"Protocol error (Page.navigate): Internal error"}]});
        return data({structuredContent:{message:args.url.endsWith("/refused") ?
          "Unable to navigate in the selected page: net::ERR_CONNECTION_REFUSED." : "Successfully navigated to " + args.url}});
      }
      if (tool === "take_snapshot") return data({content:[{type:"text",text:"Whale tab"}]});
      if (tool === "evaluate_script") return data({structuredContent:{message:'\\x60\\x60\\x60json\\n{"code":0}\\n\\x60\\x60\\x60'}});
      if (tool === "list_pages") {
        if (fs.existsSync("closed")) throw new Error("closed");
        if (fs.existsSync("internal")) return data({structuredContent:{}});
        fs.appendFileSync("reads", "x");
        const pages = [{id:2,url:"https://example.org/personal?private"}];
        if (fs.existsSync("tab")) pages.push({id:3,url:"https://example.org/owned?hidden"});
        return data({structuredContent:{pages}});
      }
      if (tool === "close_page") {
        fs.appendFileSync("closes", args.pageId + "\\n");
        return data({});
      }
      throw new Error("Unexpected tool " + tool);
    };
  `);
}

test("desktop routing distinguishes macOS Safari and Whale and Windows Whale", () => {
  assert.equal(desktopBrowser("darwin", () => "Safari.app\n"), "safari");
  assert.equal(desktopBrowser("darwin", () => "Whale.app"), "whale");
  assert.equal(desktopBrowser("darwin", () => "Google Chrome.app"), "chromium");
  assert.equal(desktopBrowser("win32", () => "ProgId    REG_SZ    WhaleHTM\r\n"), "whale");
  assert.equal(desktopBrowser("win32", () => "ProgId    REG_SZ    BraveOHTML"), "chromium");
  assert.equal(executableFor("darwin", {}, true, p => p.endsWith("/Whale")),
    "/Applications/Whale.app/Contents/MacOS/Whale");
  assert.equal(executableFor("darwin", {}, false, p => p.endsWith("/Brave Browser")),
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser");
});

test("standard Brave and Chrome on Windows and Edge on macOS work without an override", () => {
  for (const file of ["BraveSoftware/Brave-Browser/Application/brave.exe", "Google/Chrome/Application/chrome.exe"]) {
    const path = join("Local", file);
    assert.equal(executableFor("win32", { LOCALAPPDATA:"Local" }, false, p => p === path), path);
  }
  const edge = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
  assert.equal(executableFor("darwin", {}, false, p => p === edge), edge);
  const origin = "/Applications/Brave Origin.app/Contents/MacOS/Brave Origin";
  assert.equal(executableFor("darwin", {}, false, p => p === origin), origin);
});

test("Linux desktop, Debian and Ubuntu VM paths work without the desktop's PATH", () => {
  assert.equal(headlessHost("linux", {}), true);
  assert.equal(headlessHost("linux", { WAYLAND_DISPLAY: "wayland-0" }), false);
  assert.equal(headlessHost("linux", { DISPLAY: ":0" }), false);
  const find = (paths, env = {}, whale = false) =>
    executableFor("linux", env, whale, p => paths.includes(p));
  assert.equal(find(["/usr/bin/chromium", "/usr/bin/brave-origin"]), "/usr/bin/brave-origin");
  assert.equal(find(["/opt/brave-origin-bin/brave", "/usr/bin/chromium"]), "/opt/brave-origin-bin/brave");
  assert.equal(find(["/usr/bin/chromium"]), "/usr/bin/chromium");
  assert.equal(find(["/usr/bin/chromium-browser", "/snap/bin/chromium"]), "/snap/bin/chromium");
  assert.equal(profileFor("/snap/bin/chromium", {}, "/home/user"), join("/home/user/snap/chromium/common/ai-browser"));
  assert.equal(profileFor("/usr/bin/chromium", {}, "/home/user"), join("/home/user/.local/share/ai/browser"));
  assert.equal(profileFor("/snap/bin/chromium", { BROWSER_PROFILE_DIR: join(tmpdir(), "custom") }), join(tmpdir(), "custom"));
  assert.equal(find(["/usr/bin/chromium", "/custom/brave-origin"], { PATH: "/custom:/usr/bin" }), "/custom/brave-origin");
  assert.equal(find(["/usr/bin/naver-whale-stable"], {}, true), "/usr/bin/naver-whale-stable");
  assert.throws(() => find([]), /Debian.*Ubuntu/);
  assert.throws(() => find(["/usr/bin/chromium"], {}, true), /Whale/);
});

test("explicit browser requests never silently fall back or launch an unsupported mode", () => {
  for (const [args, reason] of [
    [["--browser", "safari", "open", "https://example.org", "--headless"], /headless/i],
    [["--browser", "safari", "fetch", "https://example.org"], /isolated/i],
    [["--browser", "safari", "open", "javascript:alert(1)"], /Usage|HTTP/],
    [["--browser", "unknown", "list_pages"], /--browser/],
    [["--session", "safari", "stop"], /personal Safari/],
  ]) {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
  }
});

// On a Mac these commands would open tabs in the user's Safari.
test("Safari takes the documented open URL --brief", { skip: process.platform === "darwin" }, () => {
  const open = option => spawnSync(process.execPath, [script, "--browser", "safari", "open", "https://example.org", option],
    { encoding: "utf8", env: { ...process.env, DISPLAY: ":0" } }).stderr;
  assert.match(open("--brief"), /Safari control requires macOS/);
  assert.match(open("--limit"), /Usage/);
});

test("Whale uses its own executable and profile, including on resume", t => {
  const dir = mkdtempSync(join(tmpdir(), "whale-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/bin");
  mkdirSync(bin, { recursive: true });
  fakeDaemon(bin);
  writeFileSync(join(bin, "chrome-devtools.js"), `
    const fs = require("node:fs");
    const [id, cmd, ...args] = process.argv.slice(3);
    if (cmd === "start") fs.writeFileSync("start", JSON.stringify({ id, args }));
  `);
  const exe = join(dir, process.platform === "win32" ? "whale.exe" : "whale");
  writeFileSync(exe, "");
  const profile = join(dir, "profile");
  const invoke = (...args) => spawnSync(process.execPath, [script, "--devtools", ...args], {
    cwd: dir, encoding: "utf8",
    env: { ...process.env, BROWSER_EXECUTABLE: exe, BROWSER_PROFILE_DIR: profile, AI_VENDOR_DIR: dir },
  });
  const result = invoke("--browser", "whale", "open", "https://example.org");
  assert.equal(result.status, 0, result.stderr);
  const session = result.stderr.match(/--session (whale-\S+)/)?.[1];
  assert.ok(session, result.stderr);
  const { args } = JSON.parse(readFileSync(join(dir, "start")));
  assert.equal(args[args.indexOf("--executablePath") + 1], exe);
  assert.notEqual(args[args.indexOf("--userDataDir") + 1], profile);
  assert.equal(invoke("--session", session, "take_snapshot", "3").stdout.trim(), "Whale tab");
  // DevTools reports an interrupted read as a failure although the page has moved on.
  for (const path of ["redirect", "redirect-listeners", "redirect-target"]) {
    const url = "https://example.org/" + path;
    const redirected = invoke("--session", session, "open", url);
    assert.equal(redirected.status, 0, path + " " + redirected.stderr);
    assert.match(redirected.stderr, /take_snapshot 3/);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "navigated"))), { pageId: 3, type: "url", url, timeout: 15000 });
  }
  const broken = invoke("--session", session, "open", "https://example.org/broken");
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /navigate_page failed/);
  const slow = invoke("--session", session, "open", "https://example.org/slow");
  assert.equal(slow.status, 1);
  assert.match(slow.stderr, /navigate_page timed out/);
  const refused = invoke("--session", session, "open", "https://example.org/refused");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Navigation failed. Check the URL/);
  assert.equal(readFileSync(join(dir, "closes"), "utf8"), "3\n");
});

for (const [name, win, linux] of [
  ["whale","Naver/Naver Whale/User Data","naver-whale"],
  ["chrome","Google/Chrome/User Data","google-chrome"],
  ["edge","Microsoft/Edge/User Data","microsoft-edge"],
  ["brave-browser","BraveSoftware/Brave-Browser/User Data","BraveSoftware/Brave-Browser"],
]) test("attach " + name + " reuses only the requested browser and protects its existing tabs", {
  skip: !["win32","linux"].includes(process.platform),
}, t => {
  const dir = mkdtempSync(join(tmpdir(),"named-browser-"));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const bin = join(dir, "chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/bin");
  mkdirSync(bin, {recursive:true});
  fakeDaemon(bin);
  writeFileSync(join(bin,"chrome-devtools.js"), `
    if (process.argv[4] === "start") require("node:fs").writeFileSync("args", JSON.stringify(process.argv.slice(5)));
  `);
  const invoke = (...args) => spawnSync(process.execPath,[script,"--devtools",...args],{cwd:dir, encoding:"utf8",
    env:{...process.env, LOCALAPPDATA:dir, XDG_CONFIG_HOME:dir, AI_VENDOR_DIR:dir, BROWSER_PROFILE_DIR:join(dir,"work")}});
  const profile = join(dir, process.platform === "win32" ? win : linux);
  const missing = invoke("attach",name);
  assert.match(missing.stderr, /endpoint/);
  if (name === "edge") assert.match(missing.stderr, /edge:\/\/inspect/);
  if (name === "chrome") assert.match(missing.stderr, /chrome:\/\/inspect\/#remote-debugging/);
  mkdirSync(profile, {recursive:true});
  writeFileSync(join(profile,"DevToolsActivePort"), "test");
  const result = invoke("attach", name);
  assert.equal(result.status, 0, result.stderr);
  const token = result.stderr.match(/--session (\S+)/)[1];
  const args = JSON.parse(readFileSync(join(dir,"args")));
  assert.ok(args.includes("--autoConnect"));
  assert.equal(args[args.indexOf("--userDataDir")+1],profile);
  assert.match(invoke("--session",token,"close_page","2").stderr,/not opened/i);
  assert.equal(invoke("--session",token,"list_pages").stdout.trim(),"2 https://example.org");
  writeFileSync(join(dir,"stolen"), "");
  for (const command of ["open", "fetch"]) {
    const stolen = invoke("--session",token,command,"https://example.org/new");
    assert.equal(stolen.status, 1);
    assert.match(stolen.stderr, /Could not identify the new tab/);
  }
  assert.ok(!existsSync(join(dir,"navigated")), "the user's own tab was navigated");
  rmSync(join(dir,"stolen"));
  const dialog = invoke("--session",token,"open","https://example.org/dialog");
  assert.match(dialog.stderr, /Open dialog .*dialog 3/);
  assert.equal(invoke("--session",token,"close_page","3").status, 0, "a tab stuck on a dialog can be closed");
});

test("attach brave uses an existing Origin profile without launching a browser", {
  skip: !["win32", "linux"].includes(process.platform),
}, t => {
  const dir = mkdtempSync(join(tmpdir(), "brave-attach-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/bin");
  mkdirSync(bin, { recursive: true });
  fakeDaemon(bin);
  writeFileSync(join(bin, "chrome-devtools.js"), `
    const fs = require("node:fs");
    const [, cmd, ...args] = process.argv.slice(3);
    if (cmd === "start") {
      fs.writeFileSync("args", JSON.stringify(args));
      fs.appendFileSync("starts", "x");
    }
    if (cmd === "stop") fs.unlinkSync("args");
  `);
  const profile = join(dir, "BraveSoftware/Brave-Origin", process.platform === "win32" ? "User Data" : "");
  mkdirSync(profile, {recursive:true});
  const invoke = (...options) => spawnSync(process.execPath, [script, "--devtools", ...options], {
    cwd: dir, encoding: "utf8",
    env: { ...process.env, LOCALAPPDATA: dir, XDG_CONFIG_HOME: dir, AI_VENDOR_DIR: dir, BROWSER_PROFILE_DIR: join(dir,"work") },
  });
  assert.match(invoke("attach","brave").stderr, /remote-debugging/);
  writeFileSync(join(profile, "DevToolsActivePort"), "test");
  const result = invoke("attach","brave");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "2 https://example.org");
  const token = result.stderr.match(/--session (brave-\S+)/)?.[1];
  assert.ok(token);
  writeFileSync(join(dir, "busy"), "");
  assert.match(invoke("attach","brave").stderr, /status unavailable/i);
  rmSync(join(dir, "busy"));
  const other = invoke("attach","brave").stderr.match(/--session (brave-\S+)/)[1];
  assert.notEqual(other, token);
  assert.equal(readFileSync(join(dir,"starts"),"utf8"), "x");
  assert.equal(invoke("--session",token,"open","https://example.org/owned").status, 0);
  assert.match(invoke("--session",token,"list_pages").stdout, /example.org\/owned/);
  assert.doesNotMatch(invoke("--session",other,"list_pages").stdout, /owned|hidden/);
  assert.match(invoke("--session",other,"close_page","3").stderr, /not opened/i);
  assert.equal(invoke("--session",token,"close_page","3").status, 0);
  assert.match(invoke("--session",token,"close_page","2").stderr, /not opened/i);
  assert.match(invoke("--session",token,"login","buymeacoffee").stderr, /--allow-naver-mail/);
  const args = JSON.parse(readFileSync(join(dir, "args")));
  assert.ok(args.includes("--autoConnect"));
  assert.ok(!args.includes("--idleTimeout"), "Brave should stay connected while idle");
  assert.equal(args[args.indexOf("--userDataDir")+1], profile);
  assert.ok(!args.includes("--executablePath"));
  writeFileSync(join(profile, "DevToolsActivePort"), "restarted");
  assert.match(invoke("--session",token,"list_pages").stderr, /attach brave/);
  assert.equal(readFileSync(join(dir,"reads"),"utf8"), "xxxx");
  const next = invoke("attach","brave");
  assert.equal(next.status, 0, next.stderr);
  assert.notEqual(next.stderr, result.stderr);
  assert.equal(readFileSync(join(dir,"starts"),"utf8"), "xx");
  assert.match(invoke("--session",token,"list_pages").stderr, /attach brave/);
  assert.equal(invoke("attach","brave").status, 0);
  assert.equal(readFileSync(join(dir,"starts"),"utf8"), "xx");
  rmSync(join(profile, "DevToolsActivePort"));
  assert.match(invoke("attach","brave").stderr, /remote-debugging/);
  assert.throws(() => readFileSync(join(dir,"args")), { code: "ENOENT" });
  writeFileSync(join(profile, "DevToolsActivePort"), "third");
  writeFileSync(join(dir,"internal"), "");
  const empty = invoke("attach","brave");
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stderr, /--session brave-\S+ open URL/);
  writeFileSync(join(dir,"closed"), "");
  const closed = invoke("--session",empty.stderr.match(/--session (brave-\S+)/)[1],"list_pages");
  assert.match(closed.stderr, /Brave disconnected.*attach brave/);
  assert.throws(() => readFileSync(join(dir,"args")), { code: "ENOENT" });
});

for (const [mode, options, flag] of [
  ["loopback attachment", ["attach", "http://127.0.0.1:9222"], "--browserUrl"],
  ["dedicated browser", ["open", "https://example.org", "--headless"], "--userDataDir"],
  ["temporary browser", ["open", "https://example.org", "--temporary", "--headless"], "--isolated"],
]) {
  const temporary = flag === "--isolated";
  test(mode + (temporary ? " expires after 10 idle minutes" : " stays open while idle"), t => {
    const dir = mkdtempSync(join(tmpdir(), "browser-idle-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const bin = join(dir, "chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/bin");
    mkdirSync(bin, { recursive: true });
    fakeDaemon(bin);
    writeFileSync(join(bin, "chrome-devtools.js"), `
      const fs = require("node:fs");
      const [, cmd, ...args] = process.argv.slice(3);
      if (cmd === "start") fs.writeFileSync("args", JSON.stringify(args));
      if (cmd === "stop") fs.unlinkSync("args");
    `);
    const invoke = (...args) => spawnSync(process.execPath, [script, "--devtools", ...args], {
      cwd: dir, encoding: "utf8",
      env: { ...process.env, AI_VENDOR_DIR: dir, BROWSER_EXECUTABLE: process.execPath, BROWSER_PROFILE_DIR: join(dir,"profile"),
        // Without the user's own Brave Origin, whose choice on the welcome page a lasting profile follows.
        HOME: dir, XDG_CONFIG_HOME: dir, LOCALAPPDATA: dir },
    });
    const opened = invoke(...options);
    assert.equal(opened.status, 0, opened.stderr);
    const args = JSON.parse(readFileSync(join(dir, "args")));
    assert.ok(args.includes(flag));
    assert.equal(args.includes("--chromeArg=--window-size=1440,900"), options.includes("--headless"));
    assert.equal(args.includes("--chromeArg=--disable-component-update"), temporary);
    assert.equal(args.includes("--chromeArg=--skip-origin-startup-dialog"), temporary);
    if (temporary) {
      assert.ok(args.includes("--idleTimeout"));
      assert.equal(args[args.indexOf("--idleTimeout") + 1], "600s");
    } else {
      assert.ok(!args.some(arg => /^--idle-?timeout(?:=|$)/i.test(arg)));
    }
    const token = opened.stderr.match(/--session (\S+)/)[1];
    assert.equal(invoke("--session", token, "stop").status, 0);
    assert.throws(() => readFileSync(join(dir, "args")), { code: "ENOENT" });
  });
}

test("a lasting profile skips Brave Origin's welcome page only after the user has chosen there", t => {
  const env = { XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), "browser-welcome-")) };
  t.after(() => rmSync(env.XDG_CONFIG_HOME, { recursive: true, force: true }));
  const args = () => welcomeArgs(false, "linux", env);
  const own = attachmentProfile("brave", "linux", env);
  const chosen = value => writeFileSync(join(own, "Local State"), value);
  assert.deepEqual(args(), []);
  mkdirSync(own, { recursive: true });
  for (const state of ["", "{}", '{"brave":{"origin":{"free_tier_accepted":false}}}']) {
    chosen(state);
    assert.deepEqual(args(), []);
  }
  chosen('{"brave":{"origin":{"free_tier_accepted":true}}}');
  assert.deepEqual(args(), ["--skip-origin-startup-dialog"]);
  assert.deepEqual(welcomeArgs(true, "linux", { XDG_CONFIG_HOME: "/nonexistent" }), ["--skip-origin-startup-dialog"]);
});

test("Safari attach lists existing tabs without opening a window", () => {
  const { run, opened } = safari();
  assert.match(run(["attach"]), /42\.1.*example.org/);
  assert.deepEqual(opened, []);
  if (process.platform !== "darwin") {
    const attempt = spawnSync(process.execPath, [script, "attach", "safari"], {
      encoding: "utf8", env: { ...process.env, DISPLAY: "", WAYLAND_DISPLAY: "" },
    });
    assert.match(attempt.stderr, /requires macOS/);
  }
});

test("Safari opens only a web URL and reports pages without query strings", () => {
  const { run, tab, opened } = safari();
  const result = run(["open", tab.url()]);
  assert.deepEqual(opened, [tab.url()]);
  assert.match(result, /42\.1.*example.org\/items/);
  assert.doesNotMatch(result, /secret/);
});

test("Safari addresses a specific tab and refuses stale controls after a page change", () => {
  const { run, button, tab } = safari();
  const snapshot = run(["take_snapshot", "42.1"]);
  const uid = snapshot.match(/uid=(\S+) button "Details"/)?.[1];
  assert.ok(uid, snapshot);
  run(["click", "42.1", uid]);
  assert.equal(button.clicks, 1);
  assert.throws(() => run(["click", "42.1", uid]), /snapshot/i);
  tab.url = () => "https://example.net/";
  assert.throws(() => run(["click", "42.1", uid]), /snapshot|changed/i);
  assert.throws(() => run(["read", "99.1"]), /tab/i);
  assert.equal(button.clicks, 1);
});

test("a replaced Safari button label invalidates the pending action", () => {
  const { run, button } = safari();
  const uid = run(["take_snapshot", "42.1"]).match(/uid=(\S+)/)[1];
  button.innerText = "Delete";
  assert.throws(() => run(["click", "42.1", uid]), /snapshot/i);
  assert.equal(button.clicks, 0);
});

test("Safari reads text and fills literal values without interpreting page or input text", () => {
  const { run, field } = safari();
  const uid = run(["take_snapshot", "42.1"]).match(/uid=(\S+) input "Query"/)?.[1];
  assert.ok(uid);
  const text = "'; throw new Error(1); //";
  run(["fill", "42.1", uid, text]);
  assert.equal(field.value, text);
  assert.equal(field.submitted, text);
  assert.equal(run(["read", "42.1", "main"]), "Results");
});

// Exercise the actual osascript entry and the page code in separate JS contexts.
function safari() {
  const element = (tagName, innerText) => ({
    tagName, innerText, isConnected: true, getAttribute: () => null,
    getClientRects: () => [1], checkVisibility: () => true,
  });
  const button = { ...element("BUTTON", "Details"), clicks: 0, click() { this.clicks++; } };
  // Controlled fields track direct assignments and ignore matching input events.
  const field = Object.assign(Object.create({ set value(text) { this.current = text; } }), {
    ...element("INPUT", ""), placeholder: "Query", current: "", tracked: "", submitted: "",
    focus() {}, dispatchEvent(event) {
      if (event.type === "input" && this.tracked !== this.current) this.submitted = this.current;
    },
  });
  Object.defineProperty(field, "value", {
    get() { return this.current; }, set(text) { this.tracked = this.current = text; },
  });
  const body = element("MAIN", "Results");
  const page = vm.createContext({
    document: { body, title: "Search", querySelectorAll: css => css === "main" ? [body] : [button, field] },
    location: { href: "https://example.org/items?secret=yes" }, Event,
  });
  const tab = { url: () => page.location.href };
  const opened = [];
  const app = {
    running: () => true,
    windows: () => [{ id: () => 42, tabs: () => [tab] }],
    Document: data => data, documents: { push: data => opened.push(data.url) }, activate() {},
    doJavaScript(source, { in: target }) {
      assert.equal(target, tab);
      return vm.runInContext(source, page);
    },
  };
  const context = vm.createContext({ Application: () => app, delay() {} });
  vm.runInContext(readFileSync(new URL("../scripts/safari.js", import.meta.url), "utf8"), context);
  return { run: context.run, button, field, tab, opened };
}
