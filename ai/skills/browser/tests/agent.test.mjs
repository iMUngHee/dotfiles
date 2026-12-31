import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";
import { createServer } from "node:http";
import { connect, createServer as createNetServer } from "node:net";
import { mkdtemp, rm, readFile, mkdir, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createRequire } from "node:module";
const requireModule = createRequire(import.meta.url);

const script = fileURLToPath(new URL("../browser.js", import.meta.url));
const root = await mkdtemp(join(tmpdir(), "native-browser-"));
let saves = 0;
const server = createServer((req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (req.url === "/persist") res.setHeader("Set-Cookie", "fixture=ok; Path=/; Max-Age=600");
  if (req.url === "/async")
    return res.end(
      '<main>Orders</main><script>fetch("/data").then(r=>r.text()).then(t=>document.querySelector("main").append(t))</script>'
    );
  if (req.url === "/data") return setTimeout(() => res.end(" 42"), 550);
  if (req.url === "/shell")
    return res.end(
      '<main></main><script>setTimeout(()=>document.querySelector("main").innerHTML="<button>Show details</button>",550)</script>'
    );
  if (req.url === "/error") {
    res.statusCode = 403;
    return res.end("blocked");
  }
  if (req.url === "/cookies") return res.end(req.headers.cookie?.includes("fixture=ok") ? "logged in" : "anonymous");
  if (req.url === "/links") return res.end('<a href="/late">first</a><a href="/second?secret=yes">second</a>');
  if (req.url.startsWith("/second")) return res.end("<main>second page</main>");
  if (req.url === "/spa")
    return res.end(
      `<button onclick="history.pushState({},'','/new');setTimeout(()=>document.querySelector('main').textContent='new content',600)">Details</button><main>old content</main>`
    );
  if (req.url === "/orders")
    return res.end(`<aside>Ready</aside><main title="Ready">Old</main>
      <button onclick="setTimeout(()=>document.querySelector('main').innerHTML='<b>Ready</b> 42',900)">Refresh</button>`);
  if (req.url === "/iframe") return res.end('<iframe srcdoc="<p>embedded</p>"></iframe>');
  if (req.url === "/dialog")
    return res.end(
      `<button onclick="document.querySelector('output').textContent=confirm('Send?')?'sent':'held'">Check</button><output>draft</output>`
    );
  if (req.url === "/save") {
    saves++;
    return res.end("ok");
  }
  if (req.url === "/login") return res.end("<input type=password>");
  if (req.url === "/sensitive")
    return res.end('<input value="unrelated private value" aria-label="Details"><a href="/other?key=secret">Next</a>');
  if (req.url === "/frame-done")
    return res.end(`<button onclick="fetch('/save')">Send</button><iframe srcdoc="Saved successfully"></iframe>`);
  if (req.url === "/verify") return res.end("Verify you are human");
  if (req.url === "/late")
    return res.end(
      '<main>Loading...</main><script>setTimeout(()=>document.querySelector("main").innerText="Ready 57",350)</script>'
    );
  if (req.url === "/long") return res.end("<main>" + "a".repeat(21000) + "END</main>");
  if (req.url === "/canvas")
    return res.end(`<canvas width=300 height=200></canvas><output>empty</output>
    <script>const c=document.querySelector('canvas'),g=c.getContext('2d');
    c.onpointermove=e=>{if(e.buttons){g.fillRect(e.offsetX,e.offsetY,4,4);document.querySelector('output').textContent='painted'}}</script>`);
  if (req.url === "/feed")
    return res.end(`<div id="feed" style="height:80px;overflow:auto"><p>one</p><p>two</p><p>three</p></div>
    <script>feed.onscroll=()=>setTimeout(()=>feed.innerHTML='<p>three</p><p>four</p><p>five</p>',90)</script>`);
  if (req.url === "/popup") return res.end("<button onclick=\"window.open('/late')\">Popup</button>");
  res.end(`<label>Name<input id=name></label><label>Code<input id=code></label>
    <button onclick="fetch('/save');document.querySelector('output').innerText=document.querySelector('#name').value+'/'+document.querySelector('#code').value">Verify</button><output></output>`);
});
// The page shows its result at once, which can be before the server has the save.
async function savesReach(count) {
  for (let i = 0; saves < count && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(saves, count);
}
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = "http://127.0.0.1:" + server.address().port;
after(async () => {
  server.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
});

async function run(args, input, status = 0, env = {}) {
  const child = spawn(process.execPath, [script, ...args], {
    cwd: root,
    windowsHide: true,
    timeout: 60000, // Longer than the command's own limits, so a slow step reports its reason.
    env: { ...process.env, BROWSER_PROFILE_DIR: join(root, "profile"), ...env },
  });
  let out = "",
    err = "";
  child.stdout.setEncoding("utf8").on("data", s => (out += s));
  child.stderr.setEncoding("utf8").on("data", s => (err += s));
  child.stdin.on("error", () => {}).end(input && JSON.stringify(input));
  const [code] = await once(child, "close");
  if (status !== null) assert.equal(code, status, err + " " + out.slice(0, 150));
  return { code, out, err };
}

const shortIdle = { BROWSER_TEMPORARY_IDLE_SECONDS: "2" };

for (const engine of ["agent-browser", "DevTools"]) {
  test(engine + " expires an abandoned temporary browser", async t => {
    const prefix = engine === "DevTools" ? ["--devtools"] : [];
    const first = await run([...prefix, "open", base, "--headless", "--temporary"], null, 0, {
      BROWSER_TEMPORARY_IDLE_SECONDS: "5",
    });
    const id = first.err.match(/--session (\S+)/)[1];
    t.after(() => run(["--session", id, "stop"], null, null));
    await run(["--session", id, "list_pages"]);
    if (engine === "DevTools") {
      const { client } = requireModule("../scripts/devtools.js");
      assert.match(await (await client(id)).status(), /--disable-component-update/);
    }
    // Checking capacity for another browser must not keep this one alive.
    await delay(3500);
    await run(["fetch", base]);
    // DevTools gives the daemon five extra seconds after the server shuts down.
    await delay(engine === "DevTools" ? 8000 : 3000);
    const stopped = await run(["--session", id, "stop"], null, 1);
    assert.match(stopped.err, /expired|stopped/i);
  });
}

test("a launcher interrupted while saving a session leaves no permanent lock or broken record", async () => {
  const profile = join(root, "interrupted");
  const env = { BROWSER_PROFILE_DIR: profile };
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { acquireOwnerLock } from "../../lib/owner-lock.mjs";
    import { writeFileSync } from "node:fs";
    import temporary from "./scripts/temporary.js";
    const { session } = await temporary.reserveTemporary(false, false);
    const file = process.env.BROWSER_PROFILE_DIR + "." + session + ".json";
    await acquireOwnerLock(file + ".lock");
    writeFileSync(file, "{");
    console.log(file);
  `], { cwd: new URL("../", import.meta.url), env: { ...process.env, ...env }, windowsHide: true });
  let file = "";
  child.stdout.on("data", chunk => (file += chunk));
  assert.deepEqual(await once(child, "close"), [0, null]);
  await run(["fetch", base], null, 0, env);
  for (const path of [file.trim(), file.trim() + ".lock"]) await assert.rejects(access(path), { code: "ENOENT" });
});

test("simultaneous launches share a limit and a stopped browser frees its place", async t => {
  const open = ["open", base, "--headless", "--temporary"];
  const profile = join(root, "capacity");
  const env = { BROWSER_PROFILE_DIR: profile };
  // Reserve nine places with this live process, leaving three for real browsers.
  const pending = Array.from({ length: 9 }, () => ({ token: randomUUID(), pid: process.pid, seconds: 600, reserved: Date.now() }));
  await writeFile(profile + ".temporary.json", JSON.stringify(pending));
  const sessions = new Set();
  const stop = id => run(["--session", id, "stop"], null, 0, env);
  t.after(async () => {
    for (const id of sessions) await stop(id);
  });
  const launch = async prefix => {
    const result = await run([...prefix, ...open], null, null, env);
    if (result.code === 0) sessions.add(result.err.match(/--session (\S+)/)[1]);
    return result;
  };
  // Race for the last place without concurrent cold starts of Brave.
  assert.equal((await launch(["--devtools"])).code, 0);
  assert.equal((await launch([])).code, 0);
  const results = await Promise.all([launch([]), launch([])]);
  assert.equal(sessions.size, 3);
  const denied = results.find(result => result.code === 1);
  assert.match(denied.err, /temporary.*limit/i);
  for (const id of [...pending.map(entry => entry.token), ...sessions])
    assert.ok(denied.err.includes("--session " + id + " stop"));
  const [id] = sessions;
  await stop(id);
  sessions.delete(id);
  assert.equal((await launch([])).code, 0);
});

test("stop explains a truncated or unknown session and fails", async () => {
  for (const id of ["123", "ab-" + "0".repeat(24), "ab-" + "0".repeat(24) + "." + "0".repeat(36)]) {
    assert.match((await run(["--session", id, "stop"], null, 1)).err, /invalid.*session|expired/i);
  }
});

test("native Chromium sessions group actions, keep tab identity and never replay a save", async t => {
  const first = await run(["open", base, "--headless", "--temporary"]);
  const id = first.err.match(/--session (\S+)/)?.[1];
  assert.ok(id, first.err);
  const session = ["--session", id];
  let stopped = false;
  t.after(async () => {
    if (!stopped) await run([...session, "stop"]);
  });
  assert.match(id, /^ab-/);
  const page = first.out.match(/Page (t\d+)/)[1];
  const ref = name =>
    "@" +
    first.out
      .split("\n")
      .find(l => l.includes('"' + name + '"') && l.includes("ref="))
      .match(/ref=(e\d+)/)[1];
  const result = await run(
    [...session, "batch", page],
    [
      ["fill", ref("Name"), "한 글"],
      ["fill", ref("Code"), "N-694"],
      ["click", ref("Verify")],
      ["get", "text", "output"],
    ]
  );
  assert.match(result.out, /한 글\/N-694/);
  await run([...session, "click", page, "button", "--until", "한 글/N-694"], null, 1);
  await run(
    [...session, "batch", page],
    [
      ["click", "button"],
      ["tab", "close"],
    ],
    1
  );
  await savesReach(1);
  assert.match((await run([...session, "fetch", base + "/late", "main"])).out, /Ready 57/);
  await run([...session, "fetch", base + "/login"], null, 10);
  await run([...session, "fetch", base + "/verify"], null, 11);
  const long = await run([...session, "open", base + "/long", "--brief"]);
  const another = long.out.match(/Page (t\d+)/)[1];
  assert.match((await run([...session, "read", another, "main", "--offset", "20000"])).out, /END/);
  assert.match((await run([...session, "read", page, "output"])).out, /한 글/);
  await run([...session, "close_page", another]);
  await run([...session, "click", another, "button"], null, 1);
  assert.equal(saves, 1);
  await run([...session, "stop"]);
  stopped = true;
  await run([...session, "list_pages"], null, 1);
});

test("first observation waits for a rendered shell and outstanding data, preserves failed fetch cleanup", async t => {
  const first = await run(["open", base + "/shell", "--temporary", "--headless", "--brief"]);
  const s = ["--session", first.err.match(/--session (\S+)/)[1]];
  t.after(() => run([...s, "stop"]));
  assert.match(first.out, /Show details/);
  assert.match((await run([...s, "fetch", base + "/async", "main"])).out, /Orders 42/);
  assert.match((await run([...s, "fetch", base + "/error"], null, 1)).err, /403/);
  assert.doesNotMatch((await run([...s, "list_pages"])).out, /\/async|\/error/);
});

test("native mouse input, screenshot, recycling scroll lists and popup discovery", async t => {
  const first = await run(["open", base + "/canvas", "--temporary", "--headless"]);
  const session = ["--session", first.err.match(/--session (\S+)/)[1]];
  t.after(() => run([...session, "stop"]));
  const page = first.out.match(/Page (t\d+)/)[1];
  const image = join(root, "drawing with spaces.png");
  const result = await run(
    [...session, "batch", page],
    [
      ["mouse", "move", "30", "30"],
      ["mouse", "down"],
      ["mouse", "move", "90", "90"],
      ["mouse", "up"],
      ["get", "text", "output"],
      ["screenshot", image],
    ]
  );
  assert.match(result.out, /painted/);
  assert.equal((await readFile(image)).readUInt32BE(0), 0x89504e47);
  const feed = (await run([...session, "open", base + "/feed"])).out.match(/Page (t\d+)/)[1];
  const data = await run([...session, "collect", feed, "p", "--scroll", "#feed", "--limit", "5"]);
  assert.match(data.out, /one\ntwo\nthree\nfour\nfive/);
  const popup = (await run([...session, "open", base + "/popup"])).out.match(/Page (t\d+)/)[1];
  await run([...session, "click", popup, "button"]);
  assert.match((await run([...session, "list_pages"])).out, /\/late/);
});

test("loopback clients keep personal tabs intact, reuse the attached profile and reject stale sessions", async t => {
  const { vendor } = requireModule("../scripts/devtools.js");
  const { executableFor } = requireModule("../scripts/selection.js");
  const { loadBrowser } = await import(
    pathToFileURL(
      join(vendor, "chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/third_party/index.js")
    )
  );
  const { puppeteer } = await loadBrowser();
  const browser = await puppeteer.launch({
    headless: true,
    pipe: false,
    executablePath: executableFor(process.platform, process.env),
    args: ["--no-first-run", "--no-default-browser-check"],
  });
  // A new Brave Origin profile starts on its own dialog, which is a page without a browser window. Relying on it
  // would make each opened tab the last one, and closing the last tab clears every session cookie.
  const keeper = await browser.newPage();
  const personal = (await browser.pages()).length;
  await keeper.goto(base + "/long?token=private");
  await keeper.evaluate(() => (document.cookie = "fixture=ok"));
  const endpoint = "http://127.0.0.1:" + new URL(browser.wsEndpoint()).port;
  const attach = async () => {
    const r = await run(["attach", endpoint], null, 0, shortIdle);
    assert.doesNotMatch(r.out, /private/);
    return ["--session", r.err.match(/--session (\S+)/)[1]];
  };
  let active;
  t.after(async () => {
    try {
      if (active) await run([...active, "stop"]);
    } finally {
      await browser.close();
    }
  });
  const a = (active = await attach()),
    b = await attach();
  await delay(4000);
  assert.notEqual(a[1], b[1]);
  assert.equal((await browser.pages()).length, personal);
  assert.match((await run([...a, "fetch", base + "/cookies"])).out, /logged in/);
  const opened = await run([...a, "open", base + "/links", "--brief"]);
  const source = opened.out.match(/Page (t\d+)/)[1];
  const refs = [...opened.out.matchAll(/ref=(e\d+)/g)].map(m => "@" + m[1]);
  assert.equal(refs.length, 2);
  await run([...b, "close_page", source], null, 1);
  const details = await run([...a, "read-links", source, ...refs, "--css", "main"]);
  assert.match(details.out, /Ready 57/);
  assert.match(details.out, /second page/);
  assert.doesNotMatch(details.out, /secret/);
  const pages = [...details.out.matchAll(/Page (t\d+)/g)].map(m => m[1]);
  assert.equal(pages.length, 2);
  const read = await run([...a, "read-many", ...pages.reverse(), "--css", "main"]);
  assert.match(read.out, /second page[\s\S]*Ready 57/);
  await run([...a, "close_page", source]);
  await run([...b, "stop"]);
  active = null;
  assert.ok(browser.connected);
  assert.equal(keeper.url(), base + "/long?token=private");
  active = await attach();
  await run([...a, "list_pages"], null, 1);
  await run([...active, "stop"]);
  active = null;
  if (process.platform === "win32" || process.platform === "linux") {
    const env = { LOCALAPPDATA: root, XDG_CONFIG_HOME: root };
    const dir = requireModule("../scripts/selection.js").attachmentProfile("brave", process.platform, env);
    assert.ok(dir.startsWith(root));
    await mkdir(dir, { recursive: true });
    const file = join(dir, "DevToolsActivePort");
    const ws = new URL(browser.wsEndpoint());
    await writeFile(file, ws.port + "\n" + ws.pathname);
    const named = await run(["attach", "brave"], null, 0, env);
    active = ["--session", named.err.match(/--session (\S+)/)[1]];
    assert.match((await run([...active, "fetch", base + "/cookies"], null, 0, env)).out, /logged in/);
    await writeFile(file, ws.port + "\n/devtools/browser/restarted");
    assert.match((await run([...active, "list_pages"], null, 1, env)).err, /Browser changed/);
  }
});

test(
  "a named attachment asks for approval once, waits for the answer and accepts a refusal",
  {
    skip: !["win32", "linux"].includes(process.platform),
  },
  async t => {
    const { vendor } = requireModule("../scripts/devtools.js");
    const { attachmentProfile, executableFor } = requireModule("../scripts/selection.js");
    const { loadBrowser } = await import(
      pathToFileURL(
        join(vendor, "chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/third_party/index.js")
      )
    );
    const { puppeteer } = await loadBrowser();
    const browser = await puppeteer.launch({
      headless: true,
      pipe: false,
      executablePath: executableFor(process.platform, process.env),
    });
    t.after(() => browser.close());
    const keeper = await browser.newPage();
    await keeper.goto(base + "/late");
    const windowOf = async page => {
      const cdp = await page.createCDPSession();
      return (await cdp.send("Browser.getWindowForTarget").finally(() => cdp.detach())).windowId;
    };
    const user = await windowOf(keeper);
    // Addresses by window: the user's, then those the agent opened.
    const windows = async () => {
      const found = new Map([[user, []]]);
      for (const page of await browser.pages()) {
        // The dialog of a new Brave Origin profile is a page without a browser window.
        const id = await windowOf(page).catch(() => null);
        if (!id) continue;
        found.set(id, [...(found.get(id) ?? []), page.url().replace(/^data:.*/s, "start")].sort());
      }
      return [...found.values()];
    };
    const own = await windows();
    // Stands in for a browser with approved debugging: it serves no discovery, prompts for every connection and
    // answers once the user decides. A prompt outlives a client that stopped waiting.
    const target = new URL(browser.wsEndpoint());
    const approved = new Set();
    let prompts = 0,
      decide;
    const gate = createNetServer(client => {
      client.on("error", () => {});
      client.once("data", async request => {
        if (!/^upgrade: websocket/im.test(request)) return client.end("HTTP/1.1 404 Not Found\r\n\r\n");
        prompts++;
        if (!(await decide()))
          return client.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        if (client.destroyed) return;
        approved.add(client);
        const upstream = connect(Number(target.port), "127.0.0.1");
        upstream.on("error", () => client.destroy());
        client.on("close", () => {
          approved.delete(client);
          upstream.destroy();
        });
        upstream.write(String(request).replace(/^host: .*$/im, "Host: " + target.host));
        client.pipe(upstream).pipe(client);
      });
    });
    gate.listen(0, "127.0.0.1");
    await once(gate, "listening");
    t.after(() => gate.close());
    const env = { LOCALAPPDATA: join(root, "gate"), XDG_CONFIG_HOME: join(root, "gate") };
    const dir = attachmentProfile("brave", process.platform, env);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "DevToolsActivePort"), gate.address().port + "\n" + target.pathname);

    decide = async () => false;
    const refused = await run(["attach", "brave"], null, 1, env);
    assert.match(refused.err, /declined/i);
    assert.doesNotMatch(refused.err, /127\.0\.0\.1|devtools\/browser/);
    assert.equal(prompts, 1, "a refusal must not prompt again");

    // Longer than the 5 seconds agent-browser waits for a connection.
    decide = () => new Promise(resolve => setTimeout(resolve, 7000, true));
    const attached = await run(["attach", "brave"], null, 0, env);
    let session = ["--session", attached.err.match(/--session (\S+)/)[1]];
    try {
      assert.match(attached.err, /approve/i);
      assert.equal((await browser.pages()).filter(page => page.url() === base + "/late").length, 1);
      assert.deepEqual(await windows(), own, "attaching must open nothing");
      const page = (await run([...session, "open", base + "/links"], null, 0, env)).out.match(/Page (t\d+)/)[1];
      assert.deepEqual(await windows(), [...own, [base + "/links", "start"]]);
      await keeper.bringToFront();
      await run([...session, "screenshot", page, join(root, "approved.png")], null, 0, env);
      assert.match((await run([...session, "fetch", base + "/late", "main"], null, 0, env)).out, /Ready 57/);
      const other = await run(["attach", "brave"], null, 0, env);
      assert.notEqual(other.err.match(/--session (\S+)/)[1], session[1]);
      assert.equal(prompts, 2, "one approval must serve the whole session and later clients");
      await run([...session, "open", base + "/second", base + "/orders"], null, 0, env);
      const opened = [base + "/links", base + "/orders", base + "/second"];
      assert.deepEqual(await windows(), [...own, [...opened, "start"]], "later tabs belong beside the first one");
      // Only the agent's tab in use keeps drawing out of sight, and never one of the user's.
      const listed = async () => {
        const list = `require(process.argv[1]).driver(...process.argv.slice(2))
          .then(({ invoke }) => console.log(JSON.stringify(invoke(["tab", "list"]).tabs)))`;
        const agent = requireModule.resolve("../scripts/agent.js");
        // In a process of its own, because this one has to pass the connection on meanwhile.
        const args = ["-e", list, agent, vendor, session[1].split(".")[0]];
        return JSON.parse((await promisify(execFile)(process.execPath, args)).stdout);
      };
      const drawing = async () => (await listed()).filter(tab => tab.keep === "live").map(tab => tab.url);
      assert.deepEqual(await drawing(), [base + "/orders"]);
      await run([...session, "brief", page], null, 0, env);
      assert.deepEqual(await drawing(), [base + "/links"]);
      const last = (await listed()).find(tab => tab.url === base + "/orders").tabId;
      const personal = (await listed()).find(tab => tab.url === base + "/late").tabId;
      await run([...session, "brief", personal], null, 0, env);
      assert.deepEqual(await drawing(), [base + "/links"]);
      await run([...session, "brief", last, personal], null, 0, env);
      assert.deepEqual(await drawing(), [base + "/orders"]);
      await run([...session, "open", base + "/dialog"], null, 0, env);
      assert.deepEqual(await drawing(), [base + "/dialog"]);
      const asking = (await run([...session, "list_pages"], null, 0, env)).out.match(/(t\d+).*\/dialog/)[1];
      await run([...session, "click", asking, "button"], null, 0, env);
      const since = Date.now();
      await run([...session, "brief", page], null, 0, env);
      assert.ok(Date.now() - since < 10000, "a tab that waits in a dialog must not hold up the next one");
      await run([...session, "close_page", asking], null, 0, env);
      await run([...session, "brief", last], null, 0, env);
      assert.deepEqual(await drawing(), [base + "/orders"], "a dialog must leave no other tab drawing for good");
      await run([...session, "close_page", page], null, 0, env);
      for (const tab of await browser.pages()) if (tab.url().startsWith("data:")) await tab.close();
      await delay(800);
      await run([...session, "fetch", base + "/late", "main"], null, 0, env);
      assert.deepEqual(await windows(), [...own, opened.slice(1), ["start"]], "a closed window is replaced");

      decide = async () => true;
      for (const client of approved) client.destroy();
      assert.match((await run([...session, "list_pages"], null, 1, env)).err, /attach again/i);
      assert.equal(prompts, 2, "a lost connection must not prompt until the next attach");
      session = ["--session", (await run(["attach", "brave"], null, 0, env)).err.match(/--session (\S+)/)[1]];
      assert.equal(prompts, 3);
      await run([...session, "open", base + "/links"], null, 0, env);
      assert.deepEqual(await windows(), [...own, opened.slice(1), [base + "/links", "start"]], "a new session finds it");
    } finally {
      await run([...session, "stop"], null, 0, env);
    }
    assert.deepEqual(await windows(), [...own, [base + "/orders", base + "/second"], [base + "/links"]]);
    for (let i = 0; approved.size && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(approved.size, 0, "stop must release the approved connection");
    assert.ok(browser.connected);
  }
);

test("native snapshots hide field values and links, completion in a child frame prevents replay", async t => {
  const first = await run(["open", base + "/sensitive", "--temporary", "--headless"]);
  const s = ["--session", first.err.match(/--session (\S+)/)[1]];
  t.after(() => run([...s, "stop"]));
  assert.doesNotMatch(first.out, /unrelated private value|secret/);
  const previous = saves;
  const page = (await run([...s, "open", base + "/frame-done"])).out.match(/Page (t\d+)/)[1];
  const result = await run([...s, "click", page, "button", "--until", "Saved successfully"], null, 1);
  assert.match(result.err, /Skipped the click/);
  assert.equal(saves, previous);
  const form = (await run([...s, "open", base])).out.match(/Page (t\d+)/)[1];
  await run([...s, "fill", form, "#name", "Name", "#code", "42"]);
  await run([...s, "click", form, "button", "--until", "Name/42"]);
  await savesReach(previous + 1);
});

test("read --until checks visible text in the selected region even for HTML", async t => {
  const first = await run(["open", base + "/orders", "--headless", "--temporary"]);
  const session = ["--session", first.err.match(/--session (\S+)/)[1]];
  t.after(() => run([...session, "stop"]));
  const page = first.out.match(/Page (t\d+)/)[1];
  await run([...session, "click", page, "button"]);
  const result = await run([...session, "read", page, "main", "--html", "--until", "Ready"]);
  assert.equal(result.out.trim(), "<b>Ready</b> 42");
});

test("isolated fetch, profile persistence, dialog, delayed replacement, nested documents", async t => {
  assert.match((await run(["fetch", base + "/cookies"])).out, /anonymous/);
  const start = async () => [
    "--session",
    (await run(["open", base + "/persist", "--headless"], null, 0, shortIdle)).err.match(/--session (\S+)/)[1],
  ];
  let s = await start();
  t.after(() => s && run([...s, "stop"]));
  await delay(4000);
  assert.match((await run([...s, "fetch", base + "/cookies"])).out, /logged in/);
  await run([...s, "stop"]);
  s = null;
  const again = await run(["open", base + "/cookies", "--headless"]);
  s = ["--session", again.err.match(/--session (\S+)/)[1]];
  assert.match(again.out, /logged in/);
  const open = async name => (await run([...s, "open", base + name])).out.match(/Page (t\d+)/)[1];
  const spa = await open("/spa");
  assert.match((await run([...s, "click", spa, "button", "--read", "main"])).out, /new content/);
  const frame = await open("/iframe");
  const result = await run(
    [...s, "batch", frame],
    [
      ["frame", "iframe"],
      ["get", "text", "body"],
      ["frame", "main"],
    ]
  );
  assert.match(result.out, /embedded/);
  const ask = await open("/dialog");
  await run([...s, "click", ask, "button"]);
  await run([...s, "dialog", ask, "dismiss"]);
  assert.match((await run([...s, "read", ask, "output"])).out, /held/);
});
