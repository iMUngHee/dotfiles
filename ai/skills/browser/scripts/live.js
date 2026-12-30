const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { readFileSync } = require("node:fs");
const net = require("node:net");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { setTimeout: sleep } = require("node:timers/promises");
const { parseArgs } = require("node:util");
const { executableFor, welcomeArgs } = require("./selection.js");

function address(id) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) throw new Error("Use the run ID printed by run.");
  // A short path fits the macOS Unix socket limit even with a long TMPDIR.
  return (process.platform === "win32" ? "\\\\.\\pipe\\" : "/tmp/") + "browser-live-" + id;
}

async function control(action, id) {
  const socket = net.createConnection(address(id));
  socket.setTimeout(2000, () => socket.destroy(new Error("Run did not respond.")));
  try {
    await once(socket, "connect");
    socket.write(action + "\n");
    let reply = "";
    for await (const chunk of socket) reply += chunk;
    const state = JSON.parse(reply);
    if (state.id !== id) throw new Error();
    console.log(JSON.stringify(state));
  } catch {
    throw new Error("Live run unavailable. Check the ID or the final run event.");
  } finally {
    socket.destroy();
  }
}

// Serialized into an isolated browser world. Page scripts cannot replace the policy.
function observer(decide) {
  if (typeof decide !== "function") throw new Error();
  const used = new Set();
  let interrupted = false;
  for (const type of ["pointermove", "wheel", "touchstart"]) {
    addEventListener(type, event => {
      // Brave may send a stationary pointer event at startup.
      if (event.isTrusted && (type !== "pointermove" || event.movementX || event.movementY)) interrupted = true;
    }, true);
  }
  addEventListener("keydown", e => { if (e.isTrusted && e.key === "Escape") interrupted = true; }, true);
  let image, pending, blocked = false;
  // The renderer may have stalled after the last check. Recheck synchronously
  // at pointer delivery, before the event reaches the target's handlers.
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    addEventListener(type, event => {
      if (!event.isTrusted || !pending || Math.abs(event.clientX - pending.x) >= 1 ||
          Math.abs(event.clientY - pending.y) >= 1) return;
      if (type === "pointerdown") {
        blocked = true;
        try { blocked = interrupted || JSON.stringify(pick()) !== JSON.stringify(pending); }
        catch { interrupted = true; }
      }
      if (blocked) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);
  }
  return async (frame, consumed, confirm) => {
    pending = undefined;
    if (consumed) used.add(consumed);
    if (frame) {
      const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(frame) :
        Uint8Array.from(atob(frame), c => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    }
    const decision = interrupted ? { stop: "user" } : pick();
    if (confirm && !image && decision?.x !== undefined) pending = decision;
    const discarded = blocked;
    blocked = false;
    return {decision, discarded};
  };
  function pick() {
    const result = decide(image);
    if (result == null) return null;
    if (result.done === true) return { stop: "done" };
    let best = null;
    for (const intent of Array.isArray(result) ? result : [result]) {
      const { key, priority = 0, click, press } = intent;
      if (typeof key !== "string" || !key || key.length > 256 || !Number.isFinite(priority) ||
          (click === undefined) === (press === undefined)) throw new Error();
      if (used.has(key) || best && priority <= best.priority) continue;
      if (press !== undefined) {
        if (typeof press !== "string" || !press || press === "Escape") throw new Error();
        best = { key, priority, press };
        continue;
      }
      let point = click;
      if (typeof click === "string") {
        const el = document.querySelector(click);
        if (!el || el.matches(":disabled")) continue;
        const rect = el.getBoundingClientRect();
        point = [rect.left + rect.width / 2, rect.top + rect.height / 2];
        if (!el.contains(document.elementFromPoint(...point))) continue;
      }
      if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) throw new Error();
      const [x, y] = point;
      if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight) best = { key, priority, x, y };
    }
    return best;
  }
}

async function run(url, args, { whale, headless, vendor }) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    headless: { type: "boolean" }, screen: { type: "boolean" },
    seconds: { type: "string", default: "30" }, limit: { type: "string", default: "100" },
  } });
  const seconds = Number(values.seconds), limit = Number(values.limit);
  if (positionals.length !== 1 || !Number.isInteger(seconds) || seconds < 1 || seconds > 3600 ||
      !Number.isInteger(limit) || limit < 1 || limit > 10000) {
    throw new Error("Use run URL POLICY.js [--seconds 1..3600] [--limit 1..10000] [--headless] [--screen]");
  }
  const policy = readFileSync(positionals[0], "utf8");
  const entry = join(vendor, "chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/third_party/index.js");
  const { loadBrowser } = await import(pathToFileURL(entry).href).catch(() => {
    throw new Error("Missing browser driver. Sync chrome-devtools-mcp with the repo vendor script.");
  });
  const { puppeteer } = await loadBrowser();
  const browser = await puppeteer.launch({
    executablePath: executableFor(process.platform, process.env, whale), pipe: true, headless,
    args: ["--disable-component-update", ...welcomeArgs(true)],
    defaultViewport: { width: 1024, height: 768, deviceScaleFactor: 1 },
    // Page.navigate answers only when the server does, so this outlasts the 10 seconds a page has to open.
    timeout: 15000, protocolTimeout: 12000, handleSIGINT: false, handleSIGTERM: false,
  });
  const state = { id: randomUUID(), state: "running", actions: 0, discarded: 0 };
  const report = () => console.log(JSON.stringify(state));
  let timer, closing;
  function stop(reason) {
    if (state.reason) return;
    state.reason = reason;
    state.state = "stopping";
    // Closing the disposable browser interrupts pending dialog and renderer calls.
    closing = browser.close().catch(() => { process.exitCode = 1; });
  }
  const interrupt = () => stop("user");
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  browser.on("disconnected", () => stop("disconnected"));
  const server = net.createServer(socket => {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(1000, () => socket.destroy());
    let command = "";
    socket.on("data", chunk => {
      command += chunk;
      if (command.length > 7) return socket.destroy();
      if (!command.endsWith("\n")) return;
      if (command === "halt\n") stop("halt");
      socket.end(JSON.stringify(state) + "\n");
    });
  });
  try {
    const page = (await browser.pages())[0] || await browser.newPage();
    page.on("dialog", () => stop("dialog"));
    page.on("popup", () => stop("popup"));
    page.on("close", () => stop("disconnected"));
    page.on("error", () => stop("disconnected"));
    const response = await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 10000 });
    if (!response?.ok() || new URL(page.url()).origin !== url.origin) throw new Error("Check the page's HTTP status and final origin.");
    const cdp = await page.createCDPSession();
    // An open page answers at once, so a frozen one ends the run sooner than a slow server does.
    const send = (method, params) => cdp.send(method, params, { timeout: 4000 });
    const within = call => Promise.race([call, sleep(4000, null, { ref: false }).then(() => {
      throw new Error("The page did not take a key within 4 seconds.");
    })]);
    cdp.on("Page.windowOpen", () => stop("popup"));
    cdp.on("Page.frameNavigated", ({frame}) => { if (!frame.parentId) stop("navigation"); });
    await send("Page.enable");
    await send("Runtime.enable");
    const { frameTree } = await send("Page.getFrameTree");
    const { executionContextId } = await send("Page.createIsolatedWorld", {
      frameId: frameTree.frame.id, worldName: state.id,
    });
    const init = await send("Runtime.evaluate", {
      contextId: executionContextId, expression: "(" + observer.toString() + ")(\n" + policy.trim().replace(/;$/, "") + "\n)",
    });
    if (init.exceptionDetails || !init.result.objectId) throw new Error("Expected a local JS function expression in POLICY.js.");
    let consumed, latest, decoded;
    const startStream = () => send("Page.startScreencast", { format: "jpeg", quality: 80, everyNthFrame: 1 });
    if (values.screen) {
      // Keep only the newest frame. Never replay a backlog after a renderer stall.
      cdp.on("Page.screencastFrame", ({ data, sessionId }) => {
        latest = { data, received: performance.now() };
        send("Page.screencastFrameAck", { sessionId }).catch(() => stop("disconnected"));
      });
      await startStream();
    }
    async function observe(confirm = false) {
      const frame = latest !== decoded ? latest.data : null;
      decoded = latest;
      const { result, exceptionDetails } = await send("Runtime.callFunctionOn", {
        objectId: init.result.objectId, functionDeclaration: "function(...args){return this(...args)}",
        arguments: [{ value: frame }, { value: consumed || null }, { value: confirm }],
        awaitPromise: true, returnByValue: true,
      });
      consumed = undefined;
      if (exceptionDetails) throw new Error("Policy failed. Check the selector, action, unique key and priority.");
      const { decision, discarded } = result.value;
      if (discarded) state.discarded++;
      if (decision?.stop) stop(decision.stop);
      return decision;
    }

    server.listen(address(state.id));
    await once(server, "listening");
    timer = setTimeout(() => stop("timeout"), seconds * 1000);
    report();
    while (!state.reason) {
      if (values.screen && !latest) { await sleep(4); continue; }
      const start = performance.now();
      const next = await observe();
      if (state.reason) break;
      if (!next) { await sleep(8); continue; }
      const check = await observe(true);
      if (state.reason) break;
      if (decoded && performance.now() - decoded.received > 40) {
        // Static content produces no more frames. Request a fresh first frame.
        state.discarded++;
        if (latest !== decoded) continue;
        await send("Page.stopScreencast");
        latest = undefined;
        await startStream();
        continue;
      }
      if (JSON.stringify(next) !== JSON.stringify(check) || performance.now() - start > 100) {
        state.discarded++;
        await sleep(8);
        continue;
      }
      // A dialog or disconnection may prevent acknowledgement after delivery.
      state.actions++;
      if (next.press) {
        try { await within(page.keyboard.down(next.press)); }
        finally { await within(page.keyboard.up(next.press)); }
      } else {
        const mouse = { x: next.x, y: next.y, button: "left", clickCount: 1 };
        try { await send("Input.dispatchMouseEvent", { ...mouse, type: "mousePressed", buttons: 1 }); }
        finally { await send("Input.dispatchMouseEvent", { ...mouse, type: "mouseReleased", buttons: 0 }); }
      }
      consumed = next.key;
      if (state.actions >= limit) stop("limit");
    }
  } catch (error) {
    if (!state.reason) {
      stop("error");
      throw error;
    }
  } finally {
    clearTimeout(timer);
    server.close();
    await closing;
    state.state = "stopped";
    report();
    if (!["done", "halt", "user"].includes(state.reason)) process.exitCode = 1;
  }
}

module.exports = { control, run };
