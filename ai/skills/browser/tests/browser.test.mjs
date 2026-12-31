// Before using personal profiles, check disposable browsers with a reserved tab, a cookie
// and two client IDs. Check that stale tabs, uncertain submissions and denied permission
// stop the action, and that scrolling finds late recycled rows and reports why it stopped.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { client } from "../scripts/devtools.js";
import { input } from "../scripts/input.js";
import { executableFor } from "../scripts/selection.js";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const script = fileURLToPath(new URL("../browser.js", import.meta.url));
const work = await mkdtemp(join(tmpdir(), "browser-test-"));
after(() => rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }));
const server = createServer((req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (req.url === "/data") {
    setTimeout(() => res.end("Order 57"), 1400);
    return;
  }
  if (req.url === "/token") {
    setTimeout(() => res.end("ready"), 700);
    return;
  }
  if (req.url === "/pending-image") {
    res.writeHead(200, { "Content-Type": "image/png" });
    res.flushHeaders();
    return;
  }
  if (req.url === "/pending-sync") return;
  if (req.url === "/persist") res.setHeader("Set-Cookie", "test=yes; Path=/; Max-Age=3600");
  if (["/blocked", "/forbidden"].includes(req.url)) res.statusCode = 403;
  const pages = {
    "/": `<main><button onclick="this.replaceWith('Detail 42')">Open detail</button></main>
      <article></article><iframe srcdoc="<p>Frame text</p>"></iframe>
      <script>document.querySelector("article").attachShadow({mode:"open"}).innerHTML="<b>Shadow text</b>"</script>`,
    "/search": `<form action="/results"><input aria-label="Search" name="q"></form>`,
    "/typing": `<input aria-label="Label" value="Start "><button onclick="document.querySelector('output').textContent=document.querySelector('input').value">Preview</button><output></output>`,
    "/results": "Search results",
    "/links": '<h2>Topics</h2><a href="/results?private=yes">Results</a><a href="/results?private=yes">Results</a><button role="menuitem">Other</button>',
    "/popup": '<a href="/public" target="_blank">New tab</a>',
    "/confirm": `<button onclick="document.querySelector('output').textContent=confirm('Publish draft?')?'sent':'held'">Review</button><output>draft</output>`,
    "/prompt": `<button onclick="document.querySelector('output').textContent=prompt('Label?', 'private default')">Label</button><output>draft</output>`,
    "/canvas": `<style>body{margin:0}</style><canvas></canvas><output>ready</output>
      <script>
        const c=document.querySelector("canvas"), out=document.querySelector("output");
        c.onclick=e=>out.textContent="clicked "+e.isTrusted;
        for(const type of ["pointerdown","pointermove","pointerup"])
          c.addEventListener(type,e=>out.textContent+=" "+type+":"+e.clientX+","+e.clientY);
      </script>`,
    "/upload": `<input aria-label="Photo" type=file onchange="document.querySelector('output').textContent=this.files[0].name"><output>empty</output>`,
    "/drop": `<button draggable="true" ondragstart="event.dataTransfer.setData('text/plain','ok')">Source</button>
      <button ondragover="event.preventDefault()" ondrop="event.preventDefault();this.textContent='Dropped'">Target</button>`,
    "/review": `<span onclick="this.textContent='Chosen'">Five stars</span><input type=checkbox checked aria-label="Agree">
      <input aria-label="Note" value="private draft"><button disabled>Send</button>
      <iframe title="Review editor" srcdoc="<div contenteditable=true>Write review</div>"></iframe>`,
    "/save": `<button onclick="n++;setTimeout(()=>document.querySelector('output').textContent='Saved '+n,600)">Save</button>
      <output>Draft</output><script>let n=0</script>`,
    "/forbidden": "<main>Forbidden</main>",
    "/batch-form": `<input aria-label="First"><input aria-label="Last"><input type=checkbox aria-label="Notify">
      <button onclick="const [a,b,c]=document.querySelectorAll('input');document.querySelector('output').textContent=a.value+'|'+b.value+'|'+c.checked">Preview</button><output></output>`,
    "/denied": "<title>Access Denied</title><h1>Access Denied</h1>",
    "/changes": `<button onclick="this.setAttribute('aria-pressed',true);document.querySelector('output').textContent='New result'">Compare</button>
      <output>Previous result</output><a href="/?token=private">Reference</a>
      ${Array.from({length:208},(_,i)=>'<button>Unchanged control '+i+'</button>').join('')}`,
    "/index": '<a href="/story;jsessionid=private?id=1">First story</a><a href="/story;jsessionid=private?id=2">Second story</a><button>Submit</button>',
    "/story;jsessionid=private": "<main>Story " + new URL(req.url,"http://localhost").searchParams.get("id") + "</main>",
    "/pointer": `<style>body{margin:0}div,iframe{display:block;width:100px;height:60px}</style>
      <div id="start" onmousedown="this.replaceWith(this.cloneNode())"></div>
      <div id="end" onmouseup="document.querySelector('output').textContent='released'"></div>
      <iframe srcdoc="frame"></iframe><output>waiting</output>`,
    "/receipt": `<button onclick="if(confirm('Proceed?'))setTimeout(()=>document.querySelector('main').textContent='Accepted',650)">Continue</button><main>Processing</main>`,
    "/scoped": `<aside>Ready</aside><main>Old</main>
      <button onclick="setTimeout(()=>document.querySelector('main').textContent='Ready 42',1800)">Refresh</button>`,
    "/refresh": `<aside>Updating results</aside><main>Previous</main>
      <button onclick="const m=document.querySelector('main');m.innerHTML='Updating <b>results</b>';setTimeout(()=>m.textContent='Fresh',2200)">Refresh</button>`,
    "/split": `<button onclick="document.querySelector('output').textContent='duplicate'">Submit</button>
      <output>Already <b>saved</b> successfully</output>`,
    "/huge": '<main>' + 'abcdefghij'.repeat(2300) + 'END</main><button>Last control</button>',
    "/spa": `<button onclick="history.pushState({},'', '/details');document.title='Detail';setTimeout(()=>document.querySelector('main').textContent='Fresh detail',850)">Details</button>
      <main>Old listing</main>`,
    "/iframe-result": `<button onclick="document.querySelector('iframe').contentDocument.body.textContent='Complete'">Finish</button>
      <iframe srcdoc="Working"></iframe>`,
    "/frames": '<frameset cols="50%,50%"><frame src="/subframes"><frame src="/results"></frameset>',
    "/subframes": '<frameset rows="50%,50%"><frame src="/ping"><frame src="/public"></frameset>',
    "/no-load": '<h2>Already visible</h2><img src="/pending-image">',
    "/delayed": '<button onclick="setTimeout(()=>window.open(\'/public\'),1200)">Wait</button>',
    "/late": `<main>Loading...</main><script>
      setTimeout(() => document.querySelector("main").textContent="Ready ✓", 2500)
      </script>`,
    "/authors/kim": `<main>Cloudflare integration guide</main><script>
      setInterval(() => fetch("/ping"), 150)</script>`,
    "/docs/authentication": "<p>How CAPTCHA works</p>",
    "/docs/login": "<article>Loading dock schedule</article>",
    "/public": '<header><input type="password"></header><article>Public story</article>',
    "/widget": '<main>Story</main><aside>Loading...</aside>',
    "/shell": '<nav>Menu</nav><main></main><script>setTimeout(() => document.querySelector("main").textContent="Article", 2500)</script>',
    "/session": req.headers.cookie === "test=yes" ? "Signed in" : "Guest",
    "/persist": "Remembered",
    "/orders": `<main>Orders</main><script>fetch("/data").then(r => r.text()).then(text => document.querySelector("main").append(" " + text))</script>`,
    "/slow-orders": `<main>Orders</main><script>
      fetch("/pending-sync");
      fetch("/data").then(r => r.text()).then(text => document.querySelector("main").append(" " + text));
    </script>`,
    "/chain": `<main>Orders</main><script>fetch("/token").then(() => fetch("/data")).then(r => r.text()).then(text => document.querySelector("main").append(" " + text))</script>`,
    "/blocked": "<title>Just a moment...</title><main>Checking your browser<br>Verification pending</main>",
    "/clock": '<main>Forecast <time></time></main><script>setInterval(() => document.querySelector("time").textContent=Date.now(), 50)</script>',
    "/busy": '<nav>Menu</nav><main>Loading...</main><script>setTimeout(() => document.querySelector("main").textContent="Article", 1800)</script>',
    "/display": '<div style="display:contents"><span>Kept</span></div>',
    "/common/oauth2/authorize": '<main><form><input type="email"><button>Sign in</button></form></main>',
    "/signin-test": '<button onclick="document.cookie=\'test=yes; path=/\'; this.replaceWith(\'Done\')">Confirm</button>',
    "/login-form": '<form><input type="password"><button>Sign in</button></form>',
    "/challenge": "<title>Just a moment...</title><main>Verify you are human</main>",
    "/items": "<i hidden>skip</i><i>One</i><i>Two</i>",
    "/stall": "<main>Loading…</main>",
    "/ping": "ok",
    "/empty": "<main></main>",
    "/later": "<main></main><script>setTimeout(()=>document.body.innerHTML='<h2>Delayed heading</h2>',1000)</script>",
    "/redirect": "<script>setTimeout(()=>location.replace('/links'),300)</script>",
    ...Object.fromEntries([20, 40, 60, 80, 100].map(ms =>
      ["/redirect-" + ms, `<script>setTimeout(()=>location.replace('/links'),${ms})</script>`])),
  };
  if (req.url === "/500") res.statusCode = 500;
  else if (!Object.hasOwn(pages, req.url.split("?")[0])) res.statusCode = 404;
  res.end(pages[req.url.split("?")[0]] ?? "Error page");
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
after(() => server.close());
const base = "http://127.0.0.1:" + server.address().port;

async function run(...args) {
  // Never exercise a machine's personal Safari profile during Chromium integration tests.
  const prefix = ["open", "list_pages", "stop"].includes(args[0]) ? ["--browser", "chromium"] : [];
  const child = spawn(process.execPath, [script, "--devtools", ...prefix, ...args], {
    timeout: 45000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    cwd: work, env: { ...process.env, BROWSER_PROFILE_DIR: join(work, "profile") },
  });
  let out = "", err = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { out += chunk; });
  child.stderr.setEncoding("utf8").on("data", chunk => { err += chunk; });
  const [code] = await once(child, "close");
  return { code, out: out.trim(), err: err.trim() };
}

test("help shows both the first action and how to continue", async () => {
  const result = await run("--help");
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /open URL/);
  assert.match(result.out, /--session/);
});

test("invalid requests fail before starting a browser", async () => {
  for (const args of [["open", "file:///etc/hosts"], ["fetch", "https://user:secret@example.org"],
    ["attach", "https://example.org"], ["--oops", base], ["--session", "bad", "stop"]]) {
    const result = await run(...args);
    assert.equal(result.code, 1);
    assert.match(result.err, /Usage|HTTP|loopback|session/i);
    assert.doesNotMatch(result.err, /secret/);
  }
});

for (const [path, code, expected, ...options] of [
  ["/late", 0, "Ready ✓"],
  ["/authors/kim", 0, "Cloudflare integration guide"],
  ["/docs/authentication", 0, "How CAPTCHA works"],
  ["/docs/login", 0, "Loading dock schedule"],
  ["/public", 0, "Public story"],
  ["/widget", 0, "Story\nLoading..."],
  ["/shell", 0, "Article", "main"],
  ["/busy", 0, "Menu\nArticle"],
  ["/orders", 0, "Orders Order 57"],
  ["/chain", 0, "Orders Order 57"],
  ["/blocked", 11, /verification/i],
  ["/forbidden", 1, /HTTP 403.*Stop here/i],
  ["/display", 0, "Kept", "div"],
  ["/common/oauth2/authorize", 10, /login|sign in/i],
  ["/items", 0, "One\nTwo", "i"],
  ["/items", 0, "<i hidden=\"\">skip</i><i>One</i><i>Two</i>", "body", "--html"],
  ["/login-form", 10, /login|sign in/i],
  ["/challenge", 11, /verification/i],
  ["/404", 1, /HTTP 404/],
  ["/500", 1, /HTTP 500/],
  ["/stall", 1, /ready|loading/i],
  ["/items", 1, /selector/i, "["],
]) {
  test([path, ...options].join(" "), async () => {
    const result = await run("fetch", base + path, ...options);
    assert.equal(result.code, code, result.err || result.out);
    if (code === 0) assert.equal(result.out, expected);
    else {
      assert.equal(result.out, "");
      assert.match(result.err, expected);
      if (path === "/forbidden") assert.doesNotMatch(result.err, /running browser|switch/i);
    }
  });
}

test("session fetch reads with existing cookies and closes only its own tab on every result", async t => {
  const { session, resume, page } = await openTab("/persist", "--temporary", "--headless");
  try {
    const record = join(work, "profile." + session + ".tabs.json");
    const ownership = JSON.parse(await readFile(record, "utf8"));
    assert.deepEqual(ownership.owners, [[Number(page), "session"]]);
    const before = await resume("list_pages");
    const start = performance.now();
    const result = await resume("fetch", base + "/session");
    assert.equal(result.code, 0, result.err);
    assert.equal(result.out, "Signed in");
    t.diagnostic("session fetch ms=" + Math.round(performance.now() - start));
    assert.equal((await resume("fetch", base + "/items", "i")).out, "One\nTwo");
    assert.equal((await resume("fetch", base + "/login-form")).code, 10);
    assert.equal((await resume("fetch", base + "/challenge")).code, 11);
    const denied = await resume("fetch", base + "/forbidden");
    assert.equal(denied.code, 1);
    assert.match(denied.err, /403.*Stop here/);
    assert.equal((await resume("list_pages")).out, before.out);
    assert.deepEqual(JSON.parse(await readFile(record, "utf8")), ownership);
    assert.equal((await resume("read", page)).code, 0);
  } finally { await resume("stop"); }
});

test("stop ends the daemon without waiting for the 10 second kill timeout", async t => {
  const { resume } = await openTab("/public", "--temporary", "--headless");
  const start = performance.now();
  assert.equal((await resume("stop")).code, 0);
  const elapsed = Math.round(performance.now() - start);
  t.diagnostic("stop ms=" + elapsed);
  assert.ok(elapsed < 6000, "stop took " + elapsed + " ms");
});

test("a pending sync must not hide a late order or suggest reusing a closed tab", async () => {
  const result = await run("fetch", base + "/slow-orders", "main");
  assert.equal(result.code, 0, result.err);
  assert.equal(result.out, "Orders Order 57");
  assert.match(result.err, /Requests still pending.*incomplete.*open URL.*--until/i);
});

test("a live clock does not prevent reading an article", async () => {
  const result = await run("fetch", base + "/clock");
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /^Forecast \d+/);
});

async function openTab(path, ...options) {
  const opened = await run("open", base + path, ...options);
  const match = opened.err.match(/--session ([a-f0-9-]+) take_snapshot (\d+)/);
  assert.ok(match, opened.err);
  const [, session, page] = match;
  const resume = (...args) => run("--session", session, ...args);
  return { session, page, resume, opened };
}

test("daemon status keeps CLI session identity and brief waits for rendering and redirects", async () => {
  const { session, resume, opened } = await openTab("/later", "--temporary", "--headless", "--brief");
  try {
    assert.match(opened.out, /Delayed heading/);
    const vendor = process.env.AI_VENDOR_DIR || join(homedir(), ".local/share/ai-vendor");
    const cli = join(vendor, "chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools.js");
    const status = execFileSync(process.execPath, [cli, "--sessionId", session, "status"], { encoding: "utf8" });
    assert.equal(await (await client(session)).status(), status);
    const group = await resume("open", base + "/later", base + "/redirect", base + "/empty", base + "/ping", "--brief");
    assert.equal(group.code, 1);
    assert.match(group.out, /Delayed heading/);
    assert.match(group.out, /Topics/);
    assert.match(group.out, /Page \d+ error: Page still empty/);
    assert.match(group.out, /\/ping \(0\/0 controls/);
  } finally { await resume("stop"); }
});

test("a page that redirects as soon as it has loaded still opens", async () => {
  // DevTools reads the page right after a navigation, and the redirect interrupts that read.
  const paths = [20, 40, 60, 80, 100].map(ms => "/redirect-" + ms);
  const { resume, opened } = await openTab(paths[3], "--temporary", "--headless", "--brief");
  try {
    assert.match(opened.out, /Topics/);
    const group = await resume("open", ...paths.map(path => base + path), "--brief");
    assert.equal(group.code, 0, group.out + group.err);
    assert.equal(group.out.match(/heading "Topics"/g).length, paths.length, group.out);
  } finally { await resume("stop"); }
});

test("completion spanning inline elements prevents duplicate clicks", async () => {
  const { page, resume, opened } = await openTab("/split","--headless","--temporary");
  try {
    const uid = opened.out.match(/uid=(\S+) button "Submit"/)[1];
    const result = await resume("click", page, uid, "--until", "Already saved successfully");
    assert.match(result.err, /already visible/);
    assert.equal((await resume("read",page,"output")).out, "Already saved successfully");
  } finally { await resume("stop"); }
});

test("first brief and read-links follow multiple UIDs without copying private URLs", async t => {
  const first = await openTab("/index","--temporary","--headless","--brief");
  try {
    assert.equal(first.opened.code,0,first.opened.err);
    assert.doesNotMatch(first.opened.out,/private|jsessionid/);
    const ids = [...first.opened.out.matchAll(/uid=(\S+) link/g)].map(m=>m[1]);
    assert.equal(ids.length, 2);
    const submit = first.opened.out.match(/uid=(\S+) button/)[1];
    assert.equal((await first.resume("read-links",first.page,ids[0],submit)).code,1);
    const started=Date.now();
    const stories=await first.resume("read-links",first.page,...ids,"--css","main");
    t.diagnostic("read-links ms=" + (Date.now()-started));
    assert.equal(stories.code,0,stories.err);
    for (let i=0;i<2;i++) assert.ok(stories.out.includes("uid="+ids[i]) && stories.out.includes("Story "+(i+1)));
    assert.doesNotMatch(stories.out,/private|jsessionid/);
    const listing=await first.resume("list_pages");
    assert.doesNotMatch(listing.out,/private|jsessionid/);
    assert.equal(listing.out.match(/\/story/g)?.length,2);
    assert.match((await first.resume("read", first.page)).out,/First story/);
  } finally { await first.resume("stop"); }
});

test("a drag survives replacement of the source and refuses frames", async () => {
  const {page,resume}=await openTab("/pointer","--headless","--temporary");
  try {
    assert.equal((await resume("drag", page, "10,20","10,45","10,90")).code,0);
    assert.equal((await resume("read",page,"output")).out,"released");
    assert.equal((await resume("drag", page, "10,140","10,160")).code,1);
  } finally { await resume("stop"); }
});

test("dialog confirmation and later reads wait for the expected outcome", async () => {
  const {page,resume,opened}=await openTab("/receipt","--headless","--temporary");
  try {
    const uid=opened.out.match(/uid=(\S+) button "Continue"/)[1];
    assert.match((await resume("click",page,uid)).err,/Proceed/);
    const accepted=await resume("dialog",page,"accept","--until","Accepted");
    assert.equal(accepted.code,0,accepted.err);
    const receipt=await resume("read",page,"main","--until","Accepted");
    assert.equal(receipt.out,"Accepted",receipt.err);
  } finally { await resume("stop"); }
});

test("read --until ignores matching text outside the requested region", async () => {
  const { page, resume, opened } = await openTab("/scoped", "--headless", "--temporary");
  try {
    const uid = opened.out.match(/uid=(\S+) button "Refresh"/)[1];
    const sent = await resume("click", page, uid);
    assert.equal(sent.code, 0, sent.err);
    const result = await resume("read", page, "main", "--until", "Ready");
    assert.equal(result.out, "Ready 42", result.err);
  } finally { await resume("stop"); }
});

test("read --until-gone waits for progress text to leave the requested region", async () => {
  const { page, resume, opened } = await openTab("/refresh", "--headless", "--temporary");
  try {
    const uid = opened.out.match(/uid=(\S+) button "Refresh"/)[1];
    const sent = await resume("click", page, uid);
    assert.equal(sent.code, 0, sent.err);
    assert.match(sent.out, /Updating/);
    const result = await resume("read", page, "main", "--until-gone", "Updating results");
    assert.equal(result.code, 0, result.err);
    assert.equal(result.out, "Fresh");
    assert.equal((await resume("read", page, "--until-gone", "  ")).code, 1);
  } finally { await resume("stop"); }
});

test("interaction changes hide unchanged controls and include the changed state", async t => {
  const { page, opened, resume } = await openTab("/changes","--headless","--temporary");
  try {
    const uid = opened.out.match(/uid=(\S+) button "Compare"/)[1];
    const result = await resume("click", page, uid);
    assert.equal(result.code, 0, result.err);
    const full = await resume("take_snapshot", page);
    t.diagnostic("full=" + full.out.length + " changes=" + result.out.length);
    assert.match(result.out, /- .*Previous result/);
    assert.match(result.out, /\+ .*New result/);
    assert.match(result.out, /uid=\S+ button "Compare".*pressed/);
    assert.doesNotMatch(result.out, /Unchanged control|token=private/);
    assert.ok(result.out.length < full.out.length / 10);
  } finally { await resume("stop"); }
});

test("long interactive results give a continuation without truncating one-shot fetch", async () => {
  const { page, resume, opened } = await openTab("/huge","--headless","--temporary");
  try {
    assert.match(opened.out, /--offset 20000/);
    assert.ok(opened.out.length < 20300);
    assert.match((await resume("take_snapshot",page,"--offset","20000")).out,/Last control/);
    const start = await resume("read",page,"main");
    assert.match(start.out,/--offset 20000/);
    const end = await resume("read",page,"main","--offset","20000");
    assert.equal(end.out, "abcdefghij".repeat(300)+"END");
    assert.equal((await run("fetch",base+"/huge","main")).out.length,23003);
  } finally { await resume("stop"); }
});

test("same-document click waits for replacement content after a history change", async () => {
  const { page, resume, opened } = await openTab("/spa","--headless","--temporary");
  try {
    const uid=opened.out.match(/uid=(\S+) button "Details"/)[1];
    const result=await resume("click",page,uid,"--read","main");
    assert.equal(result.code,0,result.err);
    assert.match(result.out,/Fresh detail/);
    assert.doesNotMatch(result.out,/Old listing/);
  } finally { await resume("stop"); }
});

test("completion can appear inside an iframe", async () => {
  const { page, resume, opened } = await openTab("/iframe-result","--headless","--temporary");
  try {
    const uid=opened.out.match(/uid=(\S+) button "Finish"/)[1];
    const result=await resume("click",page,uid,"--until","Complete");
    assert.equal(result.code,0,result.err);
  } finally { await resume("stop"); }
});

test("dialog shows the pending choice, handles dismissal and confirmation without listing other tabs", async () => {
  const { page, resume, opened } = await openTab("/confirm", "--headless", "--temporary");
  try {
    let uid = opened.out.match(/uid=(\S+) button "Review"/)[1];
    const clicked = await resume("click", page, uid);
    assert.match(clicked.out + clicked.err, /Publish draft\?.*dialog \d+ accept\|dismiss/s);
    for (const command of ["brief", "take_snapshot"]) {
      const blocked = await resume(command, page);
      assert.match(blocked.out + blocked.err, /dialog \d+ accept\|dismiss/);
    }
    assert.equal((await resume("dialog", page, "yes")).code, 1);
    const cancel = await resume("dialog", page, "dismiss");
    assert.equal(cancel.code, 0, cancel.err);
    assert.doesNotMatch(cancel.out, /## Pages|about:blank/);
    assert.equal((await resume("read", page, "output")).out, "held");
    uid = (await resume("brief", page)).out.match(/uid=(\S+) button "Review"/)[1];
    const pending = await resume("click-read", page, uid);
    assert.match(pending.out, /Publish draft\?.*dialog \d+ accept\|dismiss/s);
    assert.equal((await resume("dialog", page, "accept")).code, 0);
    assert.equal((await resume("read", page, "output")).out, "sent");
    assert.equal((await resume("dialog", page, "accept")).code, 1);
  } finally { await resume("stop"); }
});

test("prompt requires explicit text and never echoes a private default", async () => {
  const { page, resume, opened } = await openTab("/prompt", "--headless", "--temporary");
  try {
    const uid = opened.out.match(/uid=(\S+) button "Label"/)[1];
    const prompt = await resume("click", page, uid);
    assert.doesNotMatch(prompt.err + prompt.out, /private default/);
    const missing = await resume("dialog", page, "accept");
    assert.equal(missing.code, 1);
    assert.match(missing.err, /accept TEXT/);
    const accepted = await resume("dialog", page, "accept", "New label");
    assert.equal(accepted.code, 0, accepted.err);
    assert.equal((await resume("read", page, "output")).out, "New label");
  } finally { await resume("stop"); }
});

test("canvas gestures use viewport coordinates and reject an invalid path before drawing", async () => {
  const { page, resume } = await openTab("/canvas", "--headless", "--temporary");
  try {
    const shot = await resume("screenshot", page, "canvas.png");
    const png = await readFile(join(work,"canvas.png"));
    assert.ok(shot.out.includes(png.readUInt32BE(16)+"x"+png.readUInt32BE(20)), shot.out);
    assert.match(shot.out, /CSS.*scale/i);
    assert.equal((await resume("drag", page, "15,15", "99999,10")).code, 1);
    assert.equal((await resume("drag", page, "15,15", "1_2")).code, 1);
    assert.equal((await resume("read", page, "output")).out, "ready");
    const click = await resume("click", page, "25,30");
    assert.equal(click.code, 0, click.err);
    assert.equal((await resume("read", page, "output")).out, "clicked true");
    const draw = await resume("drag", page, "15,20", "45,55", "60,70");
    assert.equal(draw.code, 0, draw.err);
    assert.match((await resume("read", page, "output")).out, /pointerdown:15,20.*pointermove:45,55.*pointerup:60,70/);
  } finally { await resume("stop"); }
});

test("background screenshot in a headless session leaves the daemon responsive", async () => {
  const { page, resume } = await openTab("/canvas", "--headless", "--temporary");
  try {
    const other = await resume("open", base + "/public");
    const second = other.err.match(/take_snapshot (\d+)/)[1];
    assert.equal((await resume("focus", second)).code, 0);
    const start = performance.now();
    const shot = await resume("screenshot", page, "background.png");
    assert.equal(shot.code, 0, shot.err);
    assert.match(shot.out, /PNG \d+x\d+/);
    assert.equal((await resume("list_pages")).code, 0);
    assert.ok(performance.now() - start < 10000);
  } finally { await resume("stop"); }
});

test("loopback attachment captures a background tab in an externally launched headless browser", async t => {
  const vendor = process.env.AI_VENDOR_DIR || join(homedir(), ".local/share/ai-vendor");
  const entry = join(vendor, "chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/third_party/index.js");
  const { loadBrowser } = await import(pathToFileURL(entry).href);
  const { puppeteer } = await loadBrowser();
  const browser = await puppeteer.launch({
    executablePath: executableFor(process.platform, process.env, false), headless: true, pipe: false,
  });
  try {
    const foreground = await browser.newPage();
    await foreground.goto(base + "/public");
    await foreground.bringToFront();
    const port = new URL(browser.wsEndpoint()).port;
    const attached = await run("attach", "http://127.0.0.1:" + port);
    assert.equal(attached.code, 0, attached.err);
    const session = attached.err.match(/--session (\S+)/)[1];
    const resume = (...args) => run("--session", session, ...args);
    try {
      const originalTabs = await browser.pages();
      const fetched = await resume("fetch", base + "/items", "i");
      assert.equal(fetched.out, "One\nTwo", fetched.err);
      const remaining = await browser.pages();
      assert.equal(remaining.length, originalTabs.length);
      assert.ok(originalTabs.every(tab => remaining.includes(tab)));
      assert.equal(await foreground.evaluate(() => document.visibilityState), "visible");
      const opened = await resume("open", base + "/canvas");
      assert.equal(opened.code, 0, opened.err);
      const page = opened.err.match(/take_snapshot (\d+)/)[1];
      await foreground.bringToFront();
      const start = performance.now();
      const shot = await resume("screenshot", page, "attached.png");
      assert.equal(shot.code, 0, shot.err);
      assert.match(shot.out, /PNG \d+x\d+/);
      assert.equal((await resume("list_pages")).code, 0);
      const elapsed = Math.round(performance.now() - start);
      t.diagnostic("attached screenshot + list_pages ms=" + elapsed);
      assert.ok(elapsed < 10000);
    } finally { await resume("stop"); }
  } finally { await browser.close(); }
});

test("background screenshot in a visible session asks for focus without switching tabs", async () => {
  const calls = [];
  await assert.rejects(input("screenshot", 2, ["background.png"], {
    evaluate: async () => [1200, 800, true],
    call: async tool => { calls.push(tool); throw new Error("Unexpected " + tool); },
  }), /focus 2/);
  assert.deepEqual(calls, []);
});

test("upload selects an explicit local file and keeps its path private", async () => {
  const { page, resume, opened } = await openTab("/upload", "--headless", "--temporary");
  try {
    const uid = opened.out.match(/uid=(\S+) .*Photo/)[1];
    await writeFile(join(work,"sample.txt"), "fixture");
    assert.equal((await resume("upload", page, uid, "missing-file")).code, 1);
    const result = await resume("upload", page, uid, "sample.txt");
    assert.equal(result.code, 0, result.err);
    assert.ok(!result.out.includes(work));
    assert.equal((await resume("read", page, "output")).out, "sample.txt");
  } finally { await resume("stop"); }
});

test("drag between two snapshot UIDs performs a native drop", async () => {
  const { page, resume, opened } = await openTab("/drop", "--headless", "--temporary");
  try {
    const ids = [...opened.out.matchAll(/uid=(\S+) button "(?:Source|Target)"/g)].map(m=>m[1]);
    const result = await resume("drag", page, ...ids);
    assert.equal(result.code, 0, result.err);
    assert.match((await resume("read", page)).out, /Dropped/);
  } finally { await resume("stop"); }
});

test("brief flags custom review controls and embedded editors", async () => {
  const { page, resume } = await openTab("/review", "--headless", "--temporary");
  try {
    const result = await resume("brief", page);
    assert.match(result.out, /checkbox.*Agree/);
    assert.match(result.out, /iframe.*Review editor/i);
    assert.match(result.out, /take_snapshot/);
    assert.match(result.out, /Agree.*checked/);
    assert.match(result.out, /Send.*disabled/);
    assert.match(result.out, /Note.*filled/);
    assert.doesNotMatch(result.out, /private draft/);
  } finally { await resume("stop"); }
});

test("click --until checks for a new result without submitting twice", async () => {
  const { page, resume, opened } = await openTab("/save", "--headless", "--temporary");
  try {
    const uid = opened.out.match(/uid=(\S+) button "Save"/)[1];
    const saved = await resume("click", page, uid, "--until", "Saved 1");
    assert.equal(saved.code, 0, saved.err);
    assert.match(saved.out, /observed/i);
    const current = (await resume("brief", page)).out.match(/uid=(\S+) button "Save"/)[1];
    const repeated = await resume("click", page, current, "--until", "Saved 1");
    assert.equal(repeated.code, 1);
    assert.match(repeated.err, /already visible/);
    const uncertain = await resume("click", page, current, "--until", "Never shown");
    assert.equal(uncertain.code, 1);
    assert.match(uncertain.err, /unconfirmed.*do not repeat/i);
    assert.match(uncertain.err, /Saved 2/);
    assert.equal((await resume("read", page, "output")).out, "Saved 2");
  } finally { await resume("stop"); }
});

test("single open reports denied pages, login and verification and retains the tab", async () => {
  const { opened, resume } = await openTab("/denied", "--headless", "--temporary");
  try {
    assert.equal(opened.code, 1);
    assert.match(opened.err, /Access denied/i);
    for (const [path, code] of [["/500", 1], ["/login-form", 10], ["/blocked", 11], ["/forbidden", 1]]) {
      const result = await resume("open", base + path);
      assert.equal(result.code, code, result.err);
      assert.match(result.err, /take_snapshot/);
      assert.doesNotMatch(result.err, /running browser|without asking again/i);
      if (path === "/forbidden") {
        assert.match(result.err, /HTTP 403.*stop/i);
        const page = result.err.match(/take_snapshot (\d+)/)[1];
        const again = await resume("read", page);
        assert.equal(again.code, 1);
        assert.match(again.err, /HTTP 403.*stop/i);
        assert.doesNotMatch(again.err, /running browser|without asking again/i);
      }
    }
  } finally { await resume("stop"); }
});

test("read traverses visible same-origin nested framesets", async () => {
  const { page, resume } = await openTab("/frames", "--headless", "--temporary");
  try {
    const result = await resume("read", page);
    assert.match(result.out, /ok\s+Public story\s+Search results/);
  } finally { await resume("stop"); }
});

test("read tells a missing selector from an empty element", async () => {
  const { page, resume } = await openTab("/items", "--headless", "--temporary");
  try {
    const result = await resume("read", page, "main");
    assert.equal(result.code, 1);
    assert.match(result.err, /0 matches/);
  } finally { await resume("stop"); }
});

test("brief groups independent tabs and reads selected links with partial failure", async () => {
  const first = await openTab("/links", "--headless", "--temporary");
  try {
    const { resume, page } = first;
    const summary = await resume("brief", page, "--match", "Other");
    assert.equal(summary.code, 0, summary.err);
    assert.match(summary.out, /menuitem.*Other/);
    assert.doesNotMatch(summary.out, /Results/);
    const missing = await resume("brief", page, "--match", "not-on-this-page");
    assert.match(missing.out, /0 matched of [1-9]/);
    const tabs = await resume("open", base + "/links", base + "/links", "--brief");
    assert.equal(tabs.code, 0, tabs.err);
    assert.doesNotMatch(tabs.out, /private/);
    assert.match(tabs.out, /heading.*Topics/);
    const ids = [...tabs.out.matchAll(/^Page (\d+)/gm)].map(m => m[1]);
    const uids = [...tabs.out.matchAll(/uid=(\d+_\d+) link "Results"/g)].map(m => m[1]);
    assert.equal(new Set(ids).size, 2, tabs.out);
    assert.equal(uids.length, 2, tabs.out);
    const article = await resume("click-read",ids[0],uids[0],ids[1],uids[1]);
    assert.equal(article.code, 0, article.err);
    assert.equal(article.out.match(/Search results/g)?.length, 2, article.out);
    const mixed = await resume("read-many",ids[0],"99999",ids[1]);
    assert.equal(mixed.code, 1);
    assert.match(mixed.out, /Page 99999.*error/i);
    assert.equal(mixed.out.match(/Search results/g)?.length, 2);
    assert.equal((await resume("focus",ids[0])).code, 0);
    assert.equal((await resume("close_page",ids[0])).code, 0);
    assert.equal((await resume("open",base+"/links","file:///etc/hosts","--brief")).code, 1);
  } finally { await first.resume("stop"); }
});

test("brief reports failed siblings and reads a visible page even if its image never loads", async () => {
  const { resume } = await openTab("/public","--headless","--temporary");
  try {
    const result = await resume("open",base + "/500",base + "/login-form",base + "/blocked","http://127.0.0.1:1/", "--brief");
    assert.equal(result.code,1,result.out);
    assert.match(result.out,/HTTP 500/);
    assert.match(result.out,/Login required/);
    assert.match(result.out,/Verification required/);
    assert.equal(result.out.match(/error:/g)?.length,4,result.out);
    assert.match(result.err, /4.*failed/i);
    const start = performance.now();
    const slow = await resume("open",base + "/no-load",base + "/links","--brief");
    assert.equal(slow.code,0,slow.out);
    assert.match(slow.out,/Already visible/);
    assert.match(slow.out,/Topics/);
    assert.ok(performance.now() - start < 12000);
  } finally { await resume("stop"); }
});

test("a click with no observed navigation identifies same-page content", async () => {
  const { resume, page, opened } = await openTab("/delayed","--headless","--temporary");
  try {
    const uid = opened.out.match(/uid=(\S+) button "Wait"/)[1];
    const result = await resume("click", page, uid, "--read");
    assert.match(result.err,/same page|list_pages/i);
  } finally { await resume("stop"); }
});

test("read a popup without exposing or closing unrelated tabs", async () => {
  const { resume, opened, page } = await openTab("/popup", "--temporary", "--headless");
  try {
    const uid = opened.out.match(/uid=(\S+) link "New tab"/)[1];
    const popup = await resume("click",page,uid,"--read","article");
    assert.equal(popup.code, 0, popup.err);
    assert.match(popup.out, /Public story/);
    const target = popup.out.match(/^Page (\d+)/m)?.[1];
    assert.ok(target && target !== page, popup.out);
    assert.equal((await resume("close_page",target)).code, 0);
    assert.match((await resume("read",page)).out, /New tab/);
  } finally { await resume("stop"); }
});

test("a regular click tracks its popup and close does not print other tabs", async t => {
  const { resume, opened, page } = await openTab("/popup", "--temporary", "--headless");
  try {
    const uid = opened.out.match(/uid=(\S+) link "New tab"/)[1];
    const result = await resume("click",page,uid);
    const popup = result.out.match(/^Opened page (\d+)/m)?.[1];
    assert.ok(popup, result.out.slice(0,300));
    const closed = await resume("close_page",popup);
    assert.equal(closed.code,0,closed.err);
    assert.doesNotMatch(closed.out,/popup|127\.0\.0\.1/);
    t.diagnostic("opened tab=" + page + " popup=" + popup);
    assert.match((await resume("close_page",popup)).err,/not opened|protected/i);
  } finally { await resume("stop"); }
});

test("the dedicated browser shares tabs and keeps persistent cookies across restarts", async () => {
  const mode = process.env.BROWSER_TEST_HEADED === "1" ? [] : ["--headless"];
  const first = await openTab("/persist", ...mode);
  try {
    const second = await openTab("/session", ...mode);
    try {
      assert.equal(second.session, first.session);
      assert.notEqual(second.page, first.page);
      if (mode.length === 0) {
        const conflict = await run("open", base, "--headless");
        assert.equal(conflict.code, 1);
        assert.match(conflict.err, /visible/);
      }
      assert.match(second.opened.out, /Signed in/);
      assert.equal((await first.resume("read", first.page)).out, "Remembered");
      assert.match((await run("list_pages")).out, /persist/);
      assert.equal((await second.resume("close_page", second.page)).code, 0);
      assert.equal((await first.resume("read", first.page)).out, "Remembered");
    } finally {
      if (second.session !== first.session) await second.resume("stop");
    }
  } finally {
    await first.resume("stop");
  }
  const restarted = await openTab("/session", ...mode);
  try {
    assert.notEqual(restarted.session, first.session);
    assert.equal((await first.resume("read", restarted.page)).code, 1);
    assert.equal((await run("read", restarted.page)).code, 1);
    assert.match(restarted.opened.out, /Signed in/);
    assert.equal((await run("fetch", base + "/session")).out, "Guest");
  } finally {
    await restarted.resume("stop");
  }
});

test("concurrent first opens address different pages without restarting the browser", async () => {
  try {
    const [one, two] = await Promise.all([openTab("/search", "--headless"), openTab("/items", "--headless")]);
    assert.equal(one.session, two.session);
    assert.notEqual(one.page, two.page);
    assert.match(one.opened.out, /Search/);
    assert.match(two.opened.out, /Two/);
    assert.match((await one.resume("take_snapshot", one.page)).out, /Search/);
  } finally {
    await run("stop");
  }
});

test("three simultaneous isolated reads return their own documents", async () => {
  const results = await Promise.all(["/session", "/persist", "/public"].map(path => run("fetch", base + path)));
  for (const result of results) assert.equal(result.code, 0, result.err);
  assert.deepEqual(results.map(result => result.out), ["Guest", "Remembered", "Public story"]);
});

test("a browser that hangs while starting is started again once, never after navigation", async t => {
  const bin = join(work, "chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/bin");
  await mkdir(bin, { recursive: true });
  await mkdir(join(bin, "../daemon"), { recursive: true });
  await writeFile(join(bin, "../daemon/client.js"), `
    const fs = require("node:fs");
    exports.sendCommand = ({method, tool}, id, timeout) => {
      if (method === "status") throw new Error("Daemon is not running.");
      fs.appendFileSync("calls", tool+"\\n");
      if (tool === "list_pages") {
        fs.appendFileSync("deadlines", timeout+"\\n");
        if (!fs.existsSync("started")) {
          fs.writeFileSync("started", "");
          throw new Error("Timeout waiting for daemon response");
        }
        return {success:true,result:"{}"};
      }
      throw new Error("Navigation failed");
    };
  `);
  await writeFile(join(bin, "chrome-devtools.js"), `
    const fs = require("node:fs");
    const command = process.argv[4];
    fs.appendFileSync("calls", command + "\\n");
    if (process.platform === "win32" && command === "start" && !fs.existsSync(require("node:path").join(require("node:os").homedir(),".local/share/ai/browser.brave.lock"))) process.exit(1);
    console.log("{}");
  `);
  const original = { ...process.env };
  t.after(() => {
    for (const key of ["AI_VENDOR_DIR", "BROWSER_EXECUTABLE"]) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
  process.env.AI_VENDOR_DIR = work;
  process.env.BROWSER_EXECUTABLE = join(work, "brave.exe");
  const result = await run("fetch", base);
  assert.equal(result.code, 1);
  assert.match(result.err, /Check the URL/);
  assert.deepEqual((await readFile(join(work, "calls"), "utf8")).trim().split("\n"),
    ["start", "list_pages", "stop", "start", "list_pages", "new_page", "stop"]);
  assert.match(result.err, /Retrying the empty temporary browser once/);
  assert.equal(await readFile(join(work, "deadlines"), "utf8"), "8000\n15000\n");
});

test("fill accepts distinct field pairs in one action and rejects duplicates before typing", async () => {
  const { page, resume, opened } = await openTab("/batch-form", "--headless", "--temporary");
  try {
    const uid = label => opened.out.split("\n").find(line => line.includes('"' + label + '"')).match(/uid=(\S+)/)[1];
    const first = uid("First"), last = uid("Last"), notify = uid("Notify");
    const malformed = await resume("fill", page, first, "oops", first, "twice");
    assert.equal(malformed.code, 1);
    assert.match(malformed.err, /distinct/i);
    assert.doesNotMatch((await resume("brief", page)).out, /filled/);
    const sent = await resume("fill", page, first, "--First private", last, "Last private", notify, "true");
    assert.equal(sent.code, 0, sent.err);
    assert.doesNotMatch(sent.out + sent.err, /private/);
    assert.match(sent.out, /checked/);
    assert.equal((await resume("click", page, uid("Preview"))).code, 0);
    assert.equal((await resume("read", page, "output")).out, "--First private|Last private|true");
  } finally { await resume("stop"); }
});

test("type inserts Unicode at the caret without replacing or echoing the field", async () => {
  const { page, resume, opened } = await openTab("/typing","--headless","--temporary");
  try {
    const field = opened.out.match(/uid=(\S+) textbox "Label"/)[1];
    assert.equal((await resume("click",page,field)).code,0);
    assert.equal((await resume("press_key",page,"End")).code,0);
    const typed = await resume("type",page,"--한글 Mixed");
    assert.equal(typed.code,0,typed.err);
    assert.doesNotMatch(typed.out + typed.err,/한글|Mixed/);
    const preview = (await resume("brief",page)).out.match(/uid=(\S+) button "Preview"/)[1];
    assert.equal((await resume("click",page,preview)).code,0);
    assert.equal((await resume("read",page,"output")).out,"Start --한글 Mixed");
  } finally { await resume("stop"); }
});

test("fill a form, press Enter and return to the original tab", async () => {
  const { page, resume, opened } = await openTab("/search", "--headless", "--temporary");
  try {
    const uid = opened.out.match(/uid=(\S+) textbox "Search"/)?.[1];
    assert.ok(uid, opened.out);
    const fill = await resume("fill", page, uid, "blue sky");
    assert.equal(fill.code, 0, fill.err);
    assert.match(fill.out, /filled/);
    assert.doesNotMatch(fill.out, /blue sky/);
    assert.equal((await resume("press_key", page, "Enter")).code, 0);
    assert.equal((await resume("read", page)).out, "Search results");
    const back = await resume("back", page);
    assert.equal(back.code, 0);
    assert.doesNotMatch(back.out, /## Pages|about:blank/);
    assert.match((await resume("take_snapshot", page)).out, /textbox "Search"/);
    assert.equal((await resume("take_snapshot", "999")).code, 1);
  } finally {
    await resume("stop");
  }
});

test("only explicit reuse shares a session cookie across commands", async () => {
  const { page, resume } = await openTab("/signin-test", "--headless", "--temporary");
  try {
    const snapshot = await resume("take_snapshot", page);
    const uid = snapshot.out.match(/uid=(\S+) .*Confirm/)?.[1];
    assert.ok(uid, snapshot.out);
    assert.equal((await resume("click", page, uid)).code, 0);
    const [shared, isolated] = await Promise.all([resume("open", base + "/session"), run("fetch", base + "/session")]);
    assert.match(shared.out, /Signed in/, shared.err);
    assert.equal(isolated.out, "Guest", isolated.err);
    assert.equal((await resume("read", page)).out, "Done");
  } finally {
    await resume("stop");
  }
});

test("follow a snapshot reference in the original tab and refuse expired sessions", async () => {
  const { page, resume, opened } = await openTab("/", "--headless", "--temporary");
  try {
    assert.equal(opened.code, 0, opened.err);
    const snapshot = await resume("take_snapshot", page);
    assert.match(snapshot.out, /Frame text/);
    assert.match(snapshot.out, /Shadow text/);
    const uid = snapshot.out.match(/uid=(\S+) .*Open detail/)?.[1];
    assert.ok(uid, snapshot.out);
    const shot = await resume("screenshot", page, "screen.png");
    assert.equal(shot.code, 0, shot.err);
    assert.equal((await readFile(join(work, "screen.png"))).subarray(1, 4).toString(), "PNG");
    const clicked = await resume("click", page, uid);
    assert.equal(clicked.code, 0, clicked.err);
    assert.equal((await resume("read", page, "main")).out, "Detail 42");
  } finally {
    assert.equal((await resume("stop")).code, 0);
  }
  const expired = await resume("read", page);
  assert.equal(expired.code, 1);
  assert.match(expired.err, /expired|stopped/);
});
