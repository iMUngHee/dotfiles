// Replays the owner's journeys on the served page. They are listed in design-contract.md.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";

const BOARD = fileURLToPath(new URL("../board.mjs", import.meta.url));
const LIST = `<!doctype html><title>list</title><style>body{margin:0;font:16px sans-serif}button,p{display:block;margin:20px}</style>
<button id="add" onclick="this.textContent='added'">add</button>
<div data-part="list"><div data-option><p id="tight" data-fix="1">tight rows</p></div><div data-option><p>table</p></div></div>`;
const dirs = [];
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => {
  await browser?.close();
  for (const dir of dirs) { await cli("stop", dir); rmSync(dir, { recursive: true, force: true }); }
});

const cli = (...args) => new Promise(resolve => {
  execFile(process.execPath, [BOARD, ...args], (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
});
function boardDir() {
  const dir = mkdtempSync(join(tmpdir(), "board-page-"));
  dirs.push(dir);
  const phone = text => `<!doctype html><title>${text}</title><p>${text}</p>`;
  for (const [name, body] of Object.entries({ "list.html": LIST, "list2.html": LIST.replace("16px", "18px"), "a.html": phone("one"), "b.html": phone("two") })) writeFileSync(join(dir, name), body);
  return dir;
}
async function show(dir, args, view = { width: 1440, height: 900 }) {
  const shown = await cli("show", dir, ...args, "--no-open");
  assert.equal(shown.code, 0, shown.stderr);
  const page = await browser.newPage({ viewport: view }), errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await page.goto(/http\S+/.exec(shown.stdout)[0]);
  await page.locator("#stage iframe").first().waitFor();
  const screen = page.frameLocator("#stage iframe >> nth=0");
  // The screen hears of it a moment after the press; a script can click faster than that.
  const pointing = () => screen.locator("html[style*=crosshair]").waitFor();
  return Object.assign(page, { errors, screen, pointing });
}
// Sending waits for the time in which it can be taken back; leaving the page sends at once.
async function answerOf(dir, page) {
  await page.goto("about:blank");
  const waited = await cli("wait", dir, "--timeout", "10");
  assert.equal(waited.code, 0, waited.stderr);
  assert.deepEqual(page.errors, []);
  return JSON.parse(waited.stdout);
}

test("one remark, sent with the keyboard, is a whole answer", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.locator("#text").focus();
  await page.keyboard.type("too cramped");
  await page.keyboard.press("Control+Enter");
  const answer = await answerOf(dir, page);
  assert.equal(answer.kind, "fix");
  assert.deepEqual(answer.says, [{ n: 1, text: "too cramped", screen: "list" }]);
});

test("one press rejects it all, whatever was selected, and can be taken back", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["home=a.html,b.html@390x844"]);
  await page.locator(".tag").nth(1).click();
  await page.locator("#none").click();
  assert.equal(await page.locator("#answer").isVisible(), false);
  await page.locator("#undo").click();
  assert.equal(await page.locator(".tag").nth(1).getAttribute("aria-pressed"), "true", "taking it back keeps the choice");
  await page.locator("#none").click();
  assert.deepEqual(await answerOf(dir, page), { round: 1, kind: "none", says: [] });
});

test("the screen works like the app until a place is asked for, once", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.screen.locator("#add").click();
  assert.equal(await page.screen.locator("#add").textContent(), "added");
  assert.equal(await page.locator("#says li").count(), 0);
  await page.locator("#text").fill("rows touch");
  await page.locator("#point").click();
  await page.pointing();
  await page.screen.locator("#tight").click();
  await page.locator("#says li").waitFor();
  assert.equal(await page.locator("body.point").count(), 0);
  await page.screen.locator("#add").click({ button: "right" });
  await page.locator("#bubbleText").fill("wrong word");
  await page.keyboard.press("Enter");
  await page.locator("#send").click();
  const { says } = await answerOf(dir, page);
  assert.deepEqual(says.map(s => [s.text, s.place.selector, s.place.part]), [["rows touch", "#tight", "list"], ["wrong word", "#add", undefined]]);
});

test("a place can be pointed at with the keyboard", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.locator("#point").focus();
  await page.keyboard.press("Enter");
  await page.pointing();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.locator(".hover").waitFor();
  await page.keyboard.press("Enter");
  await page.locator("#bubbleText:focus").waitFor();
  await page.keyboard.type("here");
  await page.keyboard.press("Enter");
  await page.locator("#send").click();
  assert.equal((await answerOf(dir, page)).says[0].place.selector, "#tight");
});

test("a part is swapped in place and the choice goes with the answer", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.locator(".opt").nth(1).click();
  await page.screen.locator("text=table").waitFor();
  assert.equal(await page.screen.locator("#tight").isVisible(), false);
  assert.deepEqual(await page.locator(".opt").evaluateAll(all => all.map(o => o.getAttribute("aria-checked"))), ["false", "true"], "the page shows which look is chosen");
  await page.locator("#send").click();
  const answer = await answerOf(dir, page);
  assert.deepEqual([answer.kind, answer.looks], ["go", { list: { parts: { list: 1 } } }]);
});

test("nothing is made before a candidate is chosen, and the page says which", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html", "home=a.html,b.html@390x844"]);
  await page.locator("#send").click();
  assert.match(await page.locator("#toast").textContent(), /home/);
  assert.equal(await page.locator('#screens [aria-current="true"]').textContent(), "home");
  await page.locator(".tag").nth(0).click();
  await page.locator("#send").click();
  assert.deepEqual((await answerOf(dir, page)).looks.home, { whole: 0 });
});

test("a list typed in one go becomes numbered remarks", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.locator("#text").fill("1) rows touch 2) wrong word\n3) v1.2 is old");
  await page.locator("#send").click();
  assert.deepEqual((await answerOf(dir, page)).says.map(s => s.text), ["rows touch", "wrong word", "v1.2 is old"]);
});

test("a reload loses nothing", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.locator("#text").fill("first");
  await page.keyboard.press("Enter");
  await page.locator("#text").fill("half a sen");
  await page.waitForResponse(r => r.url().endsWith("/draft"));
  await page.reload();
  assert.equal(await page.locator("#says li").count(), 1);
  assert.equal(await page.locator("#text").inputValue(), "half a sen");
});

test("the next round arrives in the same window with what became of each remark", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.locator("#text").fill("rows touch");
  await page.locator("#send").click();
  await page.locator("#undo").waitFor({ state: "detached" });
  writeFileSync(join(dir, "fixes.json"), JSON.stringify([{ say: 1, did: "10px between rows", also: "the table" }]));
  const next = await cli("show", dir, "list=list2.html", "--fixes", join(dir, "fixes.json"), "--no-open");
  assert.match(next.stdout, /updated the open window/, next.stderr);
  await page.locator("#past .words").click();
  await page.locator(".fixed").waitFor();
  await page.locator("#flip").click();
  assert.equal(await page.locator(".old").isVisible(), true);
  await page.locator("#flip").click();
  await page.locator("#past .chip").click();
  assert.match(await page.locator("#send").textContent(), /^1개 다시/);
  await page.locator("#past .chip").click();
  await page.locator("#past .chip").click();
  await page.locator("#send").click();
  const answer = await answerOf(dir, page);
  assert.deepEqual(answer.says, [{ n: 1, text: "rows touch", screen: "list", again: true }]);
});

test("an earlier remark leads to every screen it was fixed on", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["home=a.html", "list=list.html"]);
  await page.locator("#text").fill("rows touch");
  await page.locator("#send").click();
  await page.locator("#undo").waitFor({ state: "detached" });
  const far = LIST.replace("<button", '<div style="height:3000px"></div><button');
  writeFileSync(join(dir, "far.html"), far);
  writeFileSync(join(dir, "fixes.json"), JSON.stringify([{ say: 1, did: "10px between rows", also: "the list" }]));
  const next = await cli("show", dir, "home=a.html", "list=far.html@800x4000", "--fixes", join(dir, "fixes.json"), "--no-open");
  assert.equal(next.code, 0, next.stderr);
  await page.locator("#past .at button").waitFor();
  assert.deepEqual(await page.locator("#past .at button").allTextContents(), ["list"]);
  await page.locator("#past .words").click();
  assert.equal(await page.locator('#screens [aria-current="true"]').textContent(), "list");
  await page.waitForFunction(() => { const r = document.querySelector(".fixed")?.getBoundingClientRect(); return r && r.top > 0 && r.bottom < innerHeight; });
});

test("a press on nothing offers a remark there and an empty note sends nothing", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.screen.locator("#tight").click();
  await page.locator("#toast button").click();
  await page.locator("#bubbleText:focus").waitFor();
  assert.equal(await page.locator("#bubbleDelete").textContent(), "취소");
  await page.locator("#send").click();
  assert.equal(await page.locator("#answer").isVisible(), true, "nothing written is not an approval");
  assert.equal(await page.locator("#says li").count(), 0);
  await page.keyboard.press("Control+Enter");
  assert.equal(await page.locator("#answer").isVisible(), true);
});

test("the keys work under a Korean input method and the focus stays where it was", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html", "home=a.html"]);
  await page.locator("#screens button").nth(1).focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "home");
  await page.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ㅊ", code: "KeyC", bubbles: true })));
  await page.locator("body.point").waitFor();
});

test("an answer that could not be sent says so until it is", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.route("**/answer", route => route.abort());
  await page.locator("#text").fill("rows touch");
  await page.locator("#send").click();
  await page.locator("#failed button").waitFor();
  assert.equal(await page.locator("#says li").count(), 1);
  await page.unroute("**/answer");
  await page.locator("#send").click();
  assert.equal((await answerOf(dir, page)).says.length, 1);
});

test("a picture takes a place with one click", { timeout: 60_000 }, async () => {
  const dir = boardDir(), art = await browser.newPage({ viewport: { width: 300, height: 200 } });
  await art.screenshot({ path: join(dir, "shot.png") });
  await art.close();
  const page = await show(dir, ["shot=shot.png"]);
  await page.screen.locator("img").click({ position: { x: 150, y: 50 } });
  await page.locator("#bubbleText").fill("here");
  await page.keyboard.press("Enter");
  await page.locator("#send").click();
  const { place } = (await answerOf(dir, page)).says[0];
  assert.deepEqual([place.ox, place.oy].map(v => Math.round(v * 100)), [50, 25]);
});

test("twenty screens open on three, and all of them are one press away", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, Array.from({ length: 20 }, (_, i) => `s${i + 1}=a.html@390x844`));
  assert.equal(await page.locator("#screens button").count(), 3);
  await page.locator("#lead button").click();
  assert.equal(await page.locator(".each").count(), 20);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".each").first().isVisible(), false);
  assert.match(await page.locator("#send").textContent(), /^20개 모두/);
  await page.locator("#lead button").click();
  await page.locator(".each").nth(11).click();
  assert.equal(await page.locator('#screens [aria-current="true"]').textContent(), "s12");
});

test("on a phone nothing scrolls sideways and the answer stays in reach", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["home=a.html,b.html@390x844", "list=list.html"], { width: 390, height: 844 });
  for (const tab of [0, 1]) {
    await page.locator("#screens button").nth(tab).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    for (const id of ["#text", "#send", "#none"]) assert.equal(await page.locator(id).evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), true, id);
  }
});

test("an exported file does not claim to have sent anything", { timeout: 60_000 }, async () => {
  const dir = boardDir(), out = join(dir, "out.html");
  await cli("show", dir, "list=list.html", "--no-open");
  await cli("export", dir, out);
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] }), page = await context.newPage();
  await page.goto(pathToFileURL(out).href);
  await page.locator("#text").fill("rows touch");
  await page.locator("#send").click();
  assert.match(await page.locator("#sent h2").textContent(), /아직 안 보냈습니다/);
  await page.locator("#sent .main").click();
  await page.locator("#sent", { hasText: "복사했습니다" }).waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /1\) rows touch/);
  await context.close();
});

test("an exported file answers a Discord web view with text", { timeout: 60_000 }, async () => {
  const dir = boardDir(), out = join(dir, "out.html");
  assert.equal((await cli("show", dir, "list=list.html", "--no-open")).code, 0);
  assert.equal((await cli("export", dir, out)).code, 0);
  const page = await browser.newPage(), html = JSON.stringify(readFileSync(out, "utf8")).replace(/</g, "\\u003c");
  // The web view frames the page without storage, links or forms, and talks over one port.
  await page.setContent(`<iframe sandbox="allow-scripts" width="900" height="700"></iframe><script>
    const channel = new MessageChannel(), frame = document.querySelector("iframe");
    window.got = []; channel.port1.onmessage = e => got.push(e.data);
    frame.onload = () => frame.contentWindow.postMessage("hello", "*", [channel.port2]);
    frame.srcdoc = ${html};</script>`);
  const board = page.frameLocator("iframe");
  await page.waitForFunction(() => window.got.length === 1);
  await board.locator("#text").fill("rows touch");
  await board.locator("#send").click();
  await page.waitForFunction(() => window.got.length === 2);
  const [ready, { draft }] = await page.evaluate(() => window.got);
  assert.deepEqual(ready, { ready: true });
  assert.match(draft, /1\) rows touch/);
});
