const { readFileSync, statSync } = require("node:fs");
const { resolve } = require("node:path");
const { stripVTControlCharacters } = require("node:util");
const { brief, changes } = require("./tabs.js");
const { hasCompletion } = require("./read.js");

// Runs in the page. Canvas apps may listen for pointer events, mouse events or both.
async function gesture(points) {
  if (points.some(([x, y]) => x >= innerWidth || y >= innerHeight)) return "Outside viewport. Refresh screenshot.";
  if (points.length === 1) return "click";
  const [start, ...moves] = points;
  const target = document.elementFromPoint(...start);
  if (!target) return "No target at the starting point.";
  if (target.matches("iframe,frame")) return "Coordinate drag inside a frame is unsupported.";
  let captured;
  function send(type, [clientX, clientY]) {
    const current = captured?.isConnected ? captured : document.elementFromPoint(clientX, clientY) || document.documentElement;
    const init = { clientX, clientY, bubbles: true, cancelable: true, composed: true,
      view: window, buttons: type === "up" ? 0 : 1, pointerType: "mouse", pointerId: 1, isPrimary: true };
    current.dispatchEvent(new PointerEvent("pointer" + type, init));
    (current.isConnected ? current : document.elementFromPoint(clientX, clientY) || document.documentElement)
      .dispatchEvent(new MouseEvent("mouse" + type, init));
  }
  // Synthetic pointers have no native capture. Honor a capture request made
  // on the source during pointerdown without changing other elements.
  const original = Object.getOwnPropertyDescriptor(target, "setPointerCapture");
  const capture = target.setPointerCapture;
  Object.defineProperty(target, "setPointerCapture", { configurable: true, value(id) {
    if (id === 1) captured = this;
    else capture.call(this, id);
  } });
  try { send("down", start); }
  finally {
    if (original) Object.defineProperty(target, "setPointerCapture", original);
    else delete target.setPointerCapture;
  }
  for (const point of moves) {
    await new Promise(resolve => setTimeout(resolve, 16));
    send("move", point);
  }
  send("up", moves.at(-1));
  return "drag";
}

async function input(action, pageId, options, { call, evaluate }, remember, { expected, headless } = {}) {
  const [first, second] = options;
  const uid = /^\d+_\d+$/;
  if (action === "dialog") {
    if (!["accept", "dismiss"].includes(first)) throw new Error("Use dialog PAGE accept [TEXT] or dismiss.");
    if (first === "accept") {
      // This read-only page tool stays available during a modal and reports its type.
      const { dialog } = await call("list_network_requests", { pageId, pageSize: 1 });
      if (!dialog) throw new Error("No open dialog. Check the tab.");
      if (dialog.type === "prompt" && second === undefined) throw new Error("A prompt needs dialog PAGE accept TEXT.");
      if (dialog.type !== "prompt" && second !== undefined) throw new Error("This dialog does not take text.");
    }
    await call("handle_dialog", { pageId, action: first, promptText: second });
    if (expected) {
      try {
        await call("wait_for", { pageId, text: [expected], visible: true, timeout: 8000 });
      } catch (error) {
        if (error.message.startsWith("Open dialog")) throw error;
        throw new Error("Dialog handled but result unconfirmed. Do not repeat the action.");
      }
      return console.log("Result text observed on page " + pageId + ".");
    }
    console.log("Dialog " + (first === "accept" ? "accepted" : "dismissed") + ". Check page " + pageId + " before continuing.");
    return;
  }
  if (action === "screenshot") {
    const filePath = resolve(first);
    // Headless Chromium can report all tabs as visible and focused, yet stall
    // the entire daemon on a background capture. Never steal desktop focus.
    if (headless) await call("select_page", { pageId, bringToFront: true });
    const [width, height, hidden] = await evaluate(pageId, () => [innerWidth, innerHeight, document.hidden]);
    if (hidden) throw new Error("Tab is hidden. Use focus " + pageId + " before taking a screenshot.");
    await call("take_screenshot", { pageId, filePath, format: "png" });
    const png = readFileSync(filePath);
    const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
    console.log("PNG " + w + "x" + h + ". CSS viewport " + width + "x" + height +
      ". Image to CSS scale x=" + (width/w).toFixed(4) + " y=" + (height/h).toFixed(4));
    return;
  }

  let tool = action, args;
  if (action === "type") {
    if (!first || /[\r\n]/.test(first)) throw new Error("Supply one line of text for the focused editor.");
    // type_text has no includeSnapshot option and its response echoes the text.
    await call("type_text", { pageId, text: first });
    console.log("Text sent to page " + pageId + ". Verify the editor before continuing.");
    return;
  } else if (action === "upload") {
    const file = resolve(second);
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error("Choose an existing local file.");
    tool = "upload_file";
    args = { uid: first, filePaths: [file] };
  } else if (action === "drag" && options.length === 2 && options.every(arg => uid.test(arg))) {
    args = { from_uid: first, to_uid: second };
  } else if (action === "drag" || action === "click" && !uid.test(first)) {
    if (options.length > 256 || options.some(p => !/^\d{1,6},\d{1,6}$/.test(p))) {
      throw new Error("Use snapshot UIDs or up to 256 viewport points in X,Y format.");
    }
    const points = options.map(p => p.split(",").map(Number));
    const result = await evaluate(pageId, gesture, points);
    if (result !== action) throw new Error(result);
    if (action === "drag") {
      console.log("Sent synthetic drag. Verify the result with screenshot.");
      return;
    }
    tool = "click_at";
    args = { x: points[0][0], y: points[0][1] };
  } else if (action === "press_key") args = { key: first };
  else if (action === "fill" && options.length > 2) {
    tool = "fill_form";
    const elements = [];
    for (let i = 0; i < options.length; i += 2) elements.push({ uid: options[i], value: options[i+1] });
    args = { elements };
  } else if (action === "fill") args = { uid: first, value: second };
  else args = { uid: first };

  const until = action === "click" && second === "--until" ? options[2] : undefined;
  const observe = action !== "upload";
  const before = observe && (await call("take_snapshot", { pageId })).snapshot;
  const hasText = node => node.role !== "RootWebArea" && node.name?.includes(until) ||
    node.children?.some(hasText);
  if (until && (hasText(before) || await evaluate(pageId, hasCompletion, until))) {
    throw new Error("Result text already visible. Skipped the click.");
  }
  const { snapshot, openedPages = [], navigatedToUrl, sameDocument } =
    await call(tool, { pageId, ...args, includeSnapshot: observe && !until }).catch(error => {
      if (tool === "fill_form") throw new Error(error.message + " Some fields may be filled. Check the form before continuing.");
      throw error;
    });
  for (const page of openedPages) {
    remember(page.id);
    console.log("Opened page " + page.id);
  }
  if (until) {
    const destination = openedPages[0]?.id ?? pageId;
    try {
      if (openedPages.length > 1) throw new Error();
      await call("wait_for", { pageId: destination, text: [until], visible: true, timeout: 8000 });
    } catch (error) {
      if (error.message.startsWith("Open dialog")) throw error;
      const current = await call("take_snapshot", {pageId}).catch(() => null);
      const delta = current?.snapshot && changes(before, current.snapshot);
      throw new Error("Result unconfirmed. Do not repeat the click. Inspect the current tabs." +
        (delta ? "\n" + delta : ""));
    }
    console.log("New text observed on page " + destination + ".");
  } else if (action === "upload") console.log("File selected. Verify the attachment on page " + pageId + ".");
  else if (!snapshot) console.log("Check page " + pageId + " with brief.");
  else if (navigatedToUrl && !sameDocument) console.log(stripVTControlCharacters(brief(snapshot, "", 20)));
  else if (!openedPages.length) console.log(changes(before, snapshot) ||
    "Action sent. No change detected yet. Inspect the page and list_pages before repeating.");
}

module.exports = { input };
