import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { openLive } from "./board-live.mjs";
import { packScreen } from "./board-pack.mjs";
import { addRound, load, pageOf, parseScreen, save, saveAnswer } from "./board-rounds.mjs";

const BOARD = fileURLToPath(new URL("./board.mjs", import.meta.url));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==", "base64");
const dirs = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

function boardDir(files = { "a.html": "<p>a</p>", "b.html": "<p>b</p>" }) {
  const dir = mkdtempSync(join(tmpdir(), "board-"));
  dirs.push(dir);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}
const cli = (...args) => new Promise(resolve => {
  execFile(process.execPath, [BOARD, ...args], (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
});
const say = (text, more) => ({ text, screen: 0, ...more });
const configOf = (dir, n) => JSON.parse(/window\.BOARD = (.*);<\/script>/.exec(pageOf(dir, n))[1]);

test("a screen argument carries a name, alternatives, a size or a local address", () => {
  assert.deepEqual(parseScreen("home=a.html,b.html@390x844"), { name: "home", live: false, sources: ["a.html", "b.html"], size: { w: 390, h: 844 } });
  assert.deepEqual(parseScreen("shots/a@2x.png"), { name: undefined, live: false, sources: ["shots/a@2x.png"], size: undefined });
  assert.deepEqual(parseScreen("http://localhost:3000/list?tab=new"), { name: undefined, live: true, sources: ["http://localhost:3000/list?tab=new"], size: undefined });
  assert.equal(parseScreen("app=http://localhost:3000/?a=b").name, "app");
});

test("a packed screen holds its styles, scripts and pictures and names what is missing", () => {
  const dir = boardDir({
    "a.html": '<!doctype html><head><link rel="stylesheet" href="a.css"><script src="a.js"></script></head><img src="a.png"><a href="b.html">b</a>',
    "a.css": "body { background: url(a.png) }", "a.js": 'const end = "</script>";', "a.png": PNG, "bad.html": '<img src="gone.png">',
  });
  const page = packScreen(dir, "a.html");
  assert.equal(page.match(/data:image\/png;base64/g).length, 2);
  assert.match(page, /const end = "<\\\/script>"/);
  assert.match(page, /<a href="b\.html">/, "links are left alone");
  assert.ok(page.indexOf("data-part") < page.indexOf("const end"), "the bridge runs before the screen's own scripts");
  assert.throws(() => packScreen(dir, "bad.html"), /gone\.png/);
});

test("only files of the board directory are shown", () => {
  const dir = boardDir({ "a.html": '<img src="../outside.png">', ".hidden.html": "x" });
  const outside = join(boardDir({ "outside.png": PNG }), "outside.png");
  symlinkSync(outside, join(dir, "link.png"));
  for (const path of [outside, "link.png", "../outside.png", ".hidden.html"]) assert.throws(() => packScreen(dir, path), /copy it into|no such file/, path);
  assert.throws(() => packScreen(dir, "a.html"), /not in/);
});

test("a picture is shown at its own size", () => {
  const dir = boardDir({ "shot.png": PNG });
  addRound(dir, { screens: ["shot.png"] });
  const [screen] = load(dir, "round-1.json").screens;
  assert.deepEqual([screen.name, screen.w, screen.h], ["shot", 2, 3]);
  assert.match(screen.files[0].html, /data-board-image/);
});

test("rejecting the drawings keeps no chosen looks, even when some were selected", () => {
  const dir = boardDir();
  addRound(dir, { screens: ["home=a.html,b.html"] });
  const answer = saveAnswer(dir, 1, { kind: "none", looks: { home: { whole: 1, parts: { menu: 2 } } }, says: [say("too plain")] });
  assert.equal("looks" in answer, false);
  assert.equal("looks" in load(dir, "answer-1.json"), false);
  assert.deepEqual(answer.says, [{ n: 1, text: "too plain", screen: "home" }]);
});

test("an answer that contradicts itself is refused, and a round has one answer", () => {
  const dir = boardDir();
  addRound(dir, { screens: ["a.html"] });
  for (const body of [{ kind: "go", says: [say("but move this")] }, { kind: "fix", says: [say("   ")] }, { kind: "maybe" }, null, []]) {
    assert.throws(() => saveAnswer(dir, 1, body), /contradicts|not an answer/, JSON.stringify(body));
  }
  saveAnswer(dir, 1, { kind: "go", says: 3, still: "x", looks: 4 });
  assert.throws(() => saveAnswer(dir, 1, { kind: "go" }), { code: 409 });
});

test("what the page sends is cut to what the round has", () => {
  const dir = boardDir();
  addRound(dir, { screens: ["home=a.html,b.html"] });
  const png = `data:image/png;base64,${PNG.toString("base64")}`;
  const answer = saveAnswer(dir, 1, {
    kind: "fix", looks: { home: { whole: 7, parts: { menu: 1, bad: "x" } }, other: { whole: 1 } },
    says: [say("here", { shots: [png, "data:text/html;base64,AAAA", "../x.png"], place: { selector: "#a", element: "A", file: 1, ox: 9, oy: "x", evil: 1 } }), say("no screen", { screen: 9, place: { selector: "p" } }), 7],
  });
  assert.deepEqual(answer.looks, { home: { parts: { menu: 1 } } });
  assert.deepEqual(answer.says[0].place, { selector: "#a", element: "A", whole: 1, ox: 1, oy: 0.5 });
  assert.equal(answer.says[0].shots.length, 1);
  assert.deepEqual(readFileSync(answer.says[0].shots[0]), PNG);
  assert.deepEqual(answer.says[1], { n: 2, text: "no screen" });
  assert.equal(answer.says.length, 2);
});

test("the next round accounts for every remark and shows the screen as it was", () => {
  const dir = boardDir();
  addRound(dir, { title: "Shop", screens: ["home=a.html,b.html", "list=a.html"] });
  saveAnswer(dir, 1, { kind: "fix", looks: { home: { whole: 1 } }, says: [say("too tight"), say("price is off")] });
  writeFileSync(join(dir, "c.html"), "<p>c</p>");
  const screens = ["home=c.html", "list=a.html"];
  assert.throws(() => addRound(dir, { screens }), /2 thing/);
  assert.throws(() => addRound(dir, { screens, fixes: [{ say: 1, did: "wider" }] }), error => /1\) "too tight".*also/s.test(error.message) && /2\) "price is off".*did/s.test(error.message));
  addRound(dir, { screens, fixes: [{ say: 1, did: "wider", also: "the table" }, { say: 2, skip: "the font decides it" }] });
  const round = load(dir, "round-2.json");
  assert.equal(round.title, "Shop");
  assert.deepEqual(round.past, [{ n: 1, text: "too tight", screen: "home", did: "wider", also: "the table" }, { n: 2, text: "price is off", screen: "home", skip: "the font decides it" }]);
  assert.match(round.screens[0].before.html, /<p>b<\/p>/, "the look the owner had chosen");
  assert.equal(round.screens[1].before, undefined, "an unchanged screen has no earlier one");
  const again = saveAnswer(dir, 2, { kind: "fix", still: [1, 9], says: [say("new")] });
  assert.deepEqual(again.says.map(({ n, text, again: repeated }) => [n, text, repeated]), [[1, "too tight", true], [2, "new", undefined]]);
});

test("what was said while rejecting a drawing is accounted for too, and marks name their screens", () => {
  const dir = boardDir({ "a.html": "<p>a</p>", "b.html": "<p>b</p>", "marked.html": '<p class=x data-fix="2 1">m</p>' });
  addRound(dir, { screens: ["home=a.html"] });
  saveAnswer(dir, 1, { kind: "none", says: [say("too plain")] });
  assert.throws(() => addRound(dir, { screens: ["home=b.html"] }), /1 thing/);
  addRound(dir, { screens: ["home=b.html", "list=marked.html"], fixes: [{ say: 1, did: "a new layout", also: "both screens" }] });
  assert.deepEqual(configOf(dir, 2).past.map(p => p.at), [[1]]);
});

const GAP = '<fieldset><legend>How far apart?</legend><input type="range" name="gap" data-set="--gap"></fieldset>';

test("questions that could not be answered, or would change nothing, are refused", () => {
  const dir = boardDir({ "a.html": "<style>p { gap: var(--gap) }</style>" });
  const ask = html => () => { writeFileSync(join(dir, "ask.html"), html); addRound(dir, { screens: ["a.html"], ask: "ask.html" }); };
  assert.throws(ask("<p>What now?</p>"), /0 questions/);
  assert.throws(ask(GAP.repeat(4)), /4 questions/);
  assert.throws(ask(GAP + '<fieldset><input name="x"></fieldset>'), /question 2 needs a <legend>/);
  assert.throws(ask("<fieldset><legend>Which?</legend><input></fieldset>"), /question 1 needs/);
  assert.throws(ask(GAP.replace("--gap", "--gpa")), /no screen uses --gpa/);
  assert.throws(ask(GAP.replace("--gap", "onclick")), /must name a custom property/);
  assert.equal(existsSync(join(dir, ".board")), false);
  ask(GAP)();
  assert.equal(configOf(dir, 1).ask.count, 1);
});

test("an answer to a question is a remark that needs no other places", () => {
  const dir = boardDir({ "a.html": "<p>--gap</p>", "b.html": "<p>b</p>", "ask.html": GAP });
  addRound(dir, { screens: ["home=a.html"], ask: "ask.html" });
  const reply = { ask: "How far apart?", name: "gap", value: 16, text: "16px", set: { "--gap": "16px" } };
  const answer = saveAnswer(dir, 1, { kind: "fix", says: [say("too plain")], answers: [reply, { ask: "left alone", text: "" }, 7] });
  assert.deepEqual(answer.says, [{ n: 1, text: "too plain", screen: "home" }, { n: 2, text: "16px", ask: "How far apart?", name: "gap", value: 16 }]);
  addRound(dir, { screens: ["home=b.html"], fixes: [{ say: 1, did: "colour", also: "none" }, { say: 2, did: "16px now" }] });
  assert.equal(load(dir, "round-2.json").past[1].ask, "How far apart?");
  assert.throws(() => saveAnswer(dir, 2, { kind: "fix", answers: [reply] }), /contradicts/, "a round without questions has no answers to them");
  saveAnswer(dir, 2, { kind: "fix", still: [2] });
  assert.deepEqual(load(dir, "answer-2.json").says, [{ n: 1, text: "16px", ask: "How far apart?", again: true }]);
});

test("a rejected or criticised drawing cannot come back unchanged", () => {
  const dir = boardDir();
  addRound(dir, { screens: ["a.html"] });
  saveAnswer(dir, 1, { kind: "none" });
  assert.throws(() => addRound(dir, { screens: ["a.html"] }), /nothing on these screens has changed/);
  addRound(dir, { screens: ["b.html"] });
  assert.deepEqual(load(dir, "round-2.json").past, []);
});

test("replacing an unanswered round keeps the account and what was typed", () => {
  const dir = boardDir();
  addRound(dir, { screens: ["a.html"] });
  saveAnswer(dir, 1, { kind: "fix", says: [say("x")] });
  addRound(dir, { screens: ["b.html"], fixes: [{ say: 1, did: "y", also: "none on the other 3" }] });
  save(dir, "draft.json", { text: "half a sentence" });
  addRound(dir, { screens: ["b.html"] });
  assert.equal(load(dir, "round-3.json").past.length, 1);
  assert.match(pageOf(dir, 3, { token: "t", addresses: {} }), /half a sentence/);
  assert.doesNotMatch(pageOf(dir, 3), /half a sentence/, "an exported file starts empty");
});

test("many screens open on the first few", () => {
  const dir = boardDir();
  addRound(dir, { screens: Array.from({ length: 4 }, (_, i) => `s${i}=a.html`) });
  addRound(dir, { screens: Array.from({ length: 20 }, (_, i) => `s${i}=a.html`) });
  assert.deepEqual([configOf(dir, 1).lead, configOf(dir, 2).lead, configOf(dir, 2).screens.length], [4, 3, 20]);
});

test("a screen cannot break out of the page it is packed into", () => {
  const dir = boardDir({ "a.html": "</script><script>alert(1)</script>" });
  addRound(dir, { screens: ["a.html"] });
  assert.doesNotMatch(pageOf(dir, 1), /<script>alert/);
});

test("the served board answers only its own page", async () => {
  const dir = boardDir();
  const shown = await cli("show", dir, "a.html", "--no-open");
  assert.equal(shown.code, 0, shown.stderr);
  const url = new URL(/http\S+/.exec(shown.stdout)[0]), token = url.searchParams.get("t");
  try {
    assert.equal((await fetch(url)).status, 200);
    assert.equal((await fetch(url.origin)).status, 403, "no token");
    const post = (path, headers, body = "{}") => fetch(url.origin + path, { method: "POST", headers, body }).then(r => r.status);
    assert.equal(await post("/answer", { "x-board": token, origin: "http://evil.example" }), 403, "another site");
    assert.equal(await post("/answer", { "x-board": token, origin: "null" }), 403, "a shown screen");
    const host = await new Promise(done => request({ host: url.hostname, port: url.port, path: `/?t=${token}`, headers: { host: "evil.example" } }, r => { r.resume(); done(r.statusCode); }).end());
    assert.equal(host, 403, "another name for this computer");
    const draft = (edit, text) => post("/draft", { "x-board": token, origin: url.origin }, JSON.stringify({ round: 1, page: 1, edit, text }));
    assert.equal(await draft("bad", "ignored"), 400);
    assert.equal(await draft(2, "kept"), 204);
    assert.equal(await draft(1, "old"), 409);
    assert.match(await (await fetch(url)).text(), /kept/);
    assert.equal(await post("/answer", { "x-board": token, origin: url.origin }, "not json"), 400);
    assert.equal((await cli("wait", dir, "--timeout", "0")).code, 3);
    assert.equal(await post("/answer", { "x-board": token, origin: url.origin }, '{"round":1,"kind":"none"}'), 204);
    assert.equal(await draft(3, "late draft"), 409);
    assert.equal(existsSync(join(dir, ".board", "draft.json")), false);
    const waited = await cli("wait", dir);
    assert.deepEqual([waited.code, JSON.parse(waited.stdout)], [0, { round: 1, kind: "none", says: [] }]);
    if (process.platform !== "win32") for (const name of readdirSync(join(dir, ".board"))) assert.equal(statSync(join(dir, ".board", name)).mode & 0o077, 0, `${name} is readable by others`);
  } finally {
    await cli("stop", dir);
  }
  await assert.rejects(fetch(url));
});

test("show reuses the running board, and a closed one is not waited for", async () => {
  const dir = boardDir();
  const address = result => /http\S+/.exec(result.stdout)?.[0];
  const first = await cli("show", dir, "a.html", "--no-open"), second = await cli("show", dir, "b.html", "--no-open"), same = await cli("show", dir, "--no-open");
  assert.match(second.stdout, /round 2/);
  assert.equal(address(first), address(second));
  assert.match(same.stdout, /round 2/);
  await cli("stop", dir);
  assert.equal((await cli("wait", dir)).code, 5);
  const reopened = await cli("show", dir, "--no-open");
  assert.equal(reopened.code, 0, reopened.stderr);
  assert.notEqual(address(reopened), address(first));
  await cli("stop", dir);
  assert.equal(existsSync(join(dir, ".board", "server.json")), false);
});

test("usage mistakes end with 2 and leave nothing behind", async () => {
  const dir = boardDir();
  for (const args of [[], ["draw"], ["show"], ["show", dir], ["show", dir, "gone.html"], ["show", dir, "a.html", "--colour", "red"], ["show", dir, "x=a.html", "x=b.html"], ["show", dir, "http://example.com/"], ["export", dir, "out.html"], ["wait", dir]]) {
    assert.equal((await cli(...args)).code, 2, args.join(" "));
  }
  assert.equal(existsSync(join(dir, ".board")), false);
});

test("export writes one file that needs no server and says when it is too large for Discord", async () => {
  const dir = boardDir({ "a.html": "<p>a</p>", "big.html": `<p>${"x".repeat(1024 * 1024)}</p>` }), out = join(dir, "out.html");
  addRound(dir, { screens: ["a.html"] });
  const small = await cli("export", dir, out);
  assert.equal(small.code, 0, small.stderr);
  assert.doesNotMatch(small.stdout, /too large/);
  assert.doesNotMatch(readFileSync(out, "utf8"), /127\.0\.0\.1/);
  addRound(dir, { screens: ["big.html"] });
  assert.match((await cli("export", dir, out)).stdout, /too large/);
});

test("a running app is shown with the bridge, and only an app of this computer", async t => {
  await assert.rejects(openLive("http://example.com/"), /this computer/);
  await assert.rejects(openLive("https://localhost/"), /this computer/);
  const app = createServer((req, res) => {
    if (req.url === "/data") return res.writeHead(200, { "content-type": "application/json", "x-origin": String(req.headers.origin) }).end("{}");
    res.writeHead(200, { "content-type": "text/html", "content-security-policy": "default-src 'none'", "x-frame-options": "DENY" }).end("<!doctype html><head></head><p>app</p>");
  });
  app.on("upgrade", (req, socket) => socket.end("HTTP/1.1 101 Switching Protocols\r\n\r\nhello"));
  await new Promise(done => app.listen(0, "127.0.0.1", done));
  const target = `http://127.0.0.1:${app.address().port}`, live = await openLive(`${target}/start?x=1`);
  t.after(() => { live.close(); app.close(); app.closeAllConnections(); });
  assert.equal(new URL(live.url).pathname, "/start");
  const page = await fetch(live.url);
  assert.equal(page.headers.get("content-security-policy"), null);
  assert.equal(page.headers.get("x-frame-options"), null);
  assert.match(await page.text(), /<head><script>[\s\S]*<p>app<\/p>/);
  const own = new URL(live.url).origin;
  assert.equal((await fetch(`${own}/data`, { headers: { origin: own } })).headers.get("x-origin"), target, "the app sees its own origin");
  const upgraded = await new Promise(done => {
    const socket = connect(Number(new URL(own).port), "127.0.0.1", () => socket.write(`GET /ws HTTP/1.1\r\nHost: ${new URL(own).host}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`));
    let text = "";
    socket.on("data", chunk => { text += chunk; }).on("end", () => done(text));
  });
  assert.match(upgraded, /hello/);
});

test("a board can hold a running app but not export it", async t => {
  const app = createServer((req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<p>app</p>"));
  await new Promise(done => app.listen(0, "127.0.0.1", done));
  t.after(() => { app.close(); app.closeAllConnections(); });
  const dir = boardDir();
  mkdirSync(join(dir, "sub"));
  const shown = await cli("show", dir, `app=http://127.0.0.1:${app.address().port}/`, "--no-open");
  try {
    assert.equal(shown.code, 0, shown.stderr);
    const page = await (await fetch(/http\S+/.exec(shown.stdout)[0])).text(), config = JSON.parse(/window\.BOARD = (.*);<\/script>/.exec(page)[1]);
    const framed = config.live.addresses[config.screens[0].files[0].url];
    assert.match(await (await fetch(framed)).text(), /<p>app<\/p>/);
    assert.match((await cli("export", dir, join(dir, "out.html"))).stderr, /running app/);
  } finally {
    await cli("stop", dir);
  }
});
