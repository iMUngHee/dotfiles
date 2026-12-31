// Replays the owner's journeys on the served page. They are listed in design-contract.md.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";

const BOARD = fileURLToPath(new URL("../board.mjs", import.meta.url));
const LIST = `<!doctype html><title>list</title><style>body{margin:0;font:16px sans-serif}button,p{display:block;margin:20px}</style>
<button id="add" onclick="this.textContent='added'">add</button>
<div data-part="list"><div data-option><p id="tight" data-fix="1">tight rows</p></div><div data-option><p>table</p></div></div>`;
const ASK = `<fieldset><legend>How far apart?</legend><input type="range" name="gap" min="2" max="24" value="10" data-unit="px" data-set="--gap"></fieldset>
<fieldset data-set="data-late"><legend>Late ones?</legend><label><input type="radio" name="late" value="edge">edge</label><label><input type="radio" name="late" value="card">whole card</label></fieldset>
<fieldset><legend>What first?</legend><ol data-order="first"><li>price</li><li>name</li><li>time</li></ol></fieldset>`;
const ASKED = '<!doctype html><style>:root { --gap: 10px } p { margin: var(--gap) } [data-late="card"] p { color: red }</style><p>row</p>';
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
  for (const [name, body] of Object.entries({ "list.html": LIST, "list2.html": LIST.replace("16px", "18px"), "a.html": phone("one"), "b.html": phone("two"), "ask.html": ASK, "asked.html": ASKED })) writeFileSync(join(dir, name), body);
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

test("answers show on the drawing, survive a reload and come back as data", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["home=a.html", "list=asked.html", "--ask", "ask.html"]);
  const ask = page.frameLocator("#ask iframe"), root = page.frameLocator("#stage iframe[title=list]").locator("html");
  assert.match(await page.locator("#send").textContent(), /모두 이대로/, "a question left alone is no answer");
  await ask.locator("[type=range]").fill("16");
  await page.locator('#screens [aria-current="true"]', { hasText: "list" }).waitFor();
  await ask.locator("text=whole card").click();
  await ask.locator("text=time").click();
  const saved = page.waitForResponse(r => r.url().endsWith("/draft") && r.request().postData().includes("time > price"));
  await ask.locator("text=price").click();
  assert.equal((await saved).status(), 204);
  await page.locator("#send", { hasText: "답한 대로" }).waitFor();
  assert.equal(await root.getAttribute("data-late"), "card");
  await page.reload();
  await ask.locator(".answered >> nth=2").waitFor();
  assert.equal(await root.getAttribute("style"), "--gap: 16px;");
  await ask.locator("[type=reset]").nth(1).click();
  await page.frameLocator("#stage iframe[title=list]").locator("html:not([data-late])").waitFor();
  await ask.locator("[type=range]").focus();
  await page.keyboard.press("Control+Enter");
  await page.locator("#sent").waitFor();
  assert.equal(await page.locator("#says li").count(), 2);
  assert.deepEqual((await answerOf(dir, page)).says, [
    { n: 1, text: "16px", ask: "How far apart?", name: "gap", value: 16 },
    { n: 2, text: "time > price", ask: "What first?", name: "first", value: ["time", "price"] },
  ]);
});

test("the place an answer changes comes into view, on a phone above the question", { timeout: 60_000 }, async () => {
  for (const view of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const dir = boardDir();
    writeFileSync(join(dir, "long.html"), ASKED.replace("</p>", '</p><div style="height:1400px"></div>'));
    const page = await show(dir, ["list=long.html@390x1500", "--ask", "ask.html"], view);
    await page.locator("#canvas").evaluate(canvas => { canvas.scrollTop = 1e6; });
    await page.frameLocator("#ask iframe").locator("text=whole card").click();
    const seen = async () => {
      const row = await page.screen.locator("p").boundingBox(), side = await page.locator("#side").boundingBox();
      return row.y >= 0 && row.y + row.height <= (view.width === 390 ? Math.max(side.y, view.height * 0.32) : view.height);
    };
    for (let tries = 0; tries < 40 && !(await seen()); tries++) await page.waitForTimeout(50);
    assert.equal(await seen(), true, `${view.width}px`);
    assert.deepEqual(page.errors, []);
  }
});

test("every kind of input is an answer, and none of them is one untouched", { timeout: 60_000 }, async () => {
  const dir = boardDir(), kinds = '<input type="checkbox" name="c" value="1" checked><input type="checkbox" name="c" value="2"><select name="s"><option value="">-<option value="x">ex</select><input type="number" name="n"><input type="color" name="k"><input type="date" name="d"><input name="t"><textarea name="a"></textarea><input type="hidden" name="h">';
  writeFileSync(join(dir, "ask.html"), `<fieldset><legend>All?</legend>${kinds}</fieldset>`);
  const page = await show(dir, ["home=a.html", "--ask", "ask.html"]), ask = page.frameLocator("#ask iframe");
  await ask.locator("[name=t]").fill("   ");
  assert.match(await page.locator("#send").textContent(), /^이대로/);
  await ask.locator("[name=c]").nth(1).check();
  await ask.locator("[name=s]").selectOption("x");
  for (const [name, value] of Object.entries({ n: "4", k: "#aa3355", d: "2027-01-08", t: "short", a: "long" })) await ask.locator(`[name=${name}]`).fill(value);
  await ask.locator("[name=h]").evaluate(h => { h.value = "own"; h.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.locator("#none").click();
  assert.deepEqual((await answerOf(dir, page)).says.map(s => s.value), [["1", "2"], "x", 4, "#aa3355", "2027-01-08", "short", "long", "own"]);
});

test("a list typed in one go becomes numbered remarks", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.locator("#text").fill("1) rows touch 2) wrong word\n3) v1.2 is old");
  await page.locator("#send").click();
  assert.deepEqual((await answerOf(dir, page)).says.map(s => s.text), ["rows touch", "wrong word", "v1.2 is old"]);
});

test("closing the tab immediately keeps the latest unsent remark", { timeout: 60_000 }, async () => {
  const dir = boardDir();
  const page = await show(dir, ["list=list.html"]);
  await page.evaluate(() => {
    for (const name of ["sessionStorage", "localStorage"]) {
      Object.defineProperty(window, name, { get() { throw new DOMException("Blocked", "SecurityError"); } });
    }
  });
  await page.locator("#text").fill("tight rows");
  await page.close();
  const reopened = await show(dir, []);
  assert.equal(await reopened.locator("#text").inputValue(), "tight rows");
  assert.equal((await cli("wait", dir, "--timeout", "0")).code, 3);
  await reopened.close();
  assert.equal((await cli("stop", dir)).code, 0);
  const restarted = await show(dir, []);
  assert.equal(await restarted.locator("#text").inputValue(), "tight rows");
  await restarted.close();
});

async function pastePicture(page) {
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d"), pixels = ctx.createImageData(256, 256);
    for (let i = 0; i < pixels.data.length; i += 65536) crypto.getRandomValues(pixels.data.subarray(i, i + 65536));
    ctx.putImageData(pixels, 0, 0);
    const png = await new Promise(resolve => canvas.toBlob(resolve));
    const data = new DataTransfer();
    data.items.add(new File([png], "example.png", { type: "image/png" }));
    document.querySelector("#text").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data }));
  });
  await page.locator("#says img").waitFor();
}

test("typing after a paste keeps the last edit without resending the picture", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  const large = r => r.method() === "POST" && r.postDataBuffer()?.length > 65536;
  let uploads = 0;
  page.on("request", r => { if (large(r)) uploads++; });
  const saved = page.waitForResponse(r => large(r.request()));
  await pastePicture(page);
  assert.equal((await saved).status(), 204);
  await page.locator("#text").pressSequentially("keep this");
  await page.close();
  assert.equal((await cli("stop", dir)).code, 0);
  const reopened = await show(dir, []);
  assert.equal(await reopened.locator("#text").inputValue(), "keep this");
  assert.equal(await reopened.locator("#says img").evaluate(img => img.decode().then(() => img.naturalWidth)), 256);
  assert.equal(uploads, 1);
  await reopened.locator("#send").click();
  const answer = await cli("wait", dir, "--timeout", "10");
  assert.equal(answer.code, 0, answer.stderr);
  assert.equal(JSON.parse(answer.stdout).says[0].shots.length, 1);
  assert.equal(existsSync(join(dir, ".board", "draft-pictures.json")), false);
  await reopened.close();
});

test("closing during a picture upload still saves the text", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.evaluate(() => {
    const send = window.fetch;
    window.fetch = (url, init) => init?.body?.length > 65536 ? new Promise(() => {}) : send(url, init);
  });
  await pastePicture(page);
  await page.locator("#text").fill("keep even this");
  await page.close();
  const reopened = await show(dir, []);
  assert.equal(await reopened.locator("#text").inputValue(), "keep even this");
  assert.equal(await reopened.locator("#says img").count(), 0);
  await reopened.close();
});

test("a failed picture save warns and the next edit retries it", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.route("**/pictures", route => route.fulfill({ status: 503 }), { times: 1 });
  await pastePicture(page);
  await page.locator("#toast", { hasText: "그림을 저장하지 못했습니다" }).waitFor();
  const retried = page.waitForResponse(r => r.url().endsWith("/pictures"));
  await page.locator("#text").fill("retry");
  assert.equal((await retried).status(), 204);
  await page.reload();
  assert.equal(await page.locator("#says img").count(), 1);
  await page.close();
});

test("a refused draft leaves the text available to copy", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.route("**/draft", route => route.fulfill({ status: 503 }));
  await page.locator("#text").fill("tight rows");
  await page.locator("#toast", { hasText: "초안을 저장하지 못했습니다" }).waitFor({ timeout: 5000 });
  assert.equal(await page.locator("#text").inputValue(), "tight rows");
  await page.close();
});

test("a draft too large for keepalive still saves while open", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  const text = "a".repeat(65537);
  const saved = page.waitForResponse(r => r.url().endsWith("/draft"));
  await page.locator("#text").fill(text);
  assert.equal((await saved).status(), 204);
  await page.reload();
  assert.equal((await page.locator("#text").inputValue()).length, text.length);
  await page.close();
});

test("a reload loses nothing", { timeout: 60_000 }, async () => {
  const dir = boardDir(), page = await show(dir, ["list=list.html"]);
  await page.locator("#text").fill("first");
  await page.keyboard.press("Enter");
  await page.locator("#text").fill("half a sen");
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
  const name = process.platform === "win32" ? "A & B's" : 'A & "B"';
  await art.screenshot({ path: join(dir, `${name}.png`) });
  await art.close();
  const page = await show(dir, [`shot=${name}.png`]);
  await page.screen.locator("img").waitFor();
  const picture = page.screen.getByRole("img", { name, exact: true });
  assert.equal(await picture.count(), 1);
  await picture.click({ position: { x: 150, y: 50 } });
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
  assert.equal((await cli("show", dir, "list=asked.html", "--ask", "ask.html", "--no-open")).code, 0);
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
  await board.frameLocator("#ask iframe").locator("[type=range]").fill("16");
  await board.locator("#send", { hasText: "답한 대로" }).waitFor();
  await board.locator("#text").fill("rows touch");
  await board.locator("#send").click();
  await page.waitForFunction(() => window.got.length === 2);
  const [ready, { draft }] = await page.evaluate(() => window.got);
  assert.deepEqual(ready, { ready: true });
  assert.match(draft, /1\) rows touch\n2\) How far apart\? → 16px/);
});
