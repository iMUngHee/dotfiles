const { readFileSync } = require("node:fs");
const { stripVTControlCharacters } = require("node:util");
const { extract, report, chunk, hasCompletion } = require("./read.js");

// Runs in the page. Skip polling for a completed result, but never treat a
// pending shell or the previous SPA view as the result of a click.
async function readPage(read, selector, html, wait, previous) {
  const end = Date.now() + 8000;
  do {
    const next = await read(selector, html, true, wait);
    if (!next.pending && (next.code !== 0 || next.value !== previous)) return next;
    await new Promise(done => setTimeout(done, 120));
  } while (Date.now() < end);
  return {
    code: 1,
    error: previous
      ? "Content did not change. Check tabs before repeating the click."
      : "Content still pending. Check the selector or inspect the tab.",
  };
}

function readCommand(selector, html, wait, previous) {
  return [
    "eval",
    "(" + readPage + ")(" + extract + ",..." + JSON.stringify([selector, html, wait, previous]) + ")",
  ];
}

function readReady(batch, command) {
  const end = Date.now() + 3500;
  const pending = ["network", "requests", "--type", "xhr,fetch"];
  let [requests, answer] = batch([pending, command]);
  while (requests.requests?.some(r => r.status === undefined)) {
    if (Date.now() >= end) {
      console.error("Requests still pending. Check the result with read PAGE CSS --until TEXT.");
      break;
    }
    [, requests, answer] = batch([["wait", "160"], pending, command]);
  }
  return answer.result;
}

function print(data, offset = 0) {
  let text = data.snapshot ?? data.text ?? data.html ?? data.value ?? data.path ?? data.result;
  if (data.snapshot) {
    // Full snapshots repeat the value in nested StaticText nodes.
    let fieldDepth = Infinity;
    const lines = [];
    for (const line of text.split("\n")) {
      const depth = line.search(/\S/);
      if (depth < 0 || depth > fieldDepth) continue;
      fieldDepth = Infinity;
      if (/^\s*- (?:textbox|searchbox|spinbutton|combobox)\b/.test(line)) {
        fieldDepth = depth;
        lines.push(line.replace(/(\]):.*$/, "$1"));
      } else lines.push(line);
    }
    text = lines.join("\n");
  }
  if (text === undefined) {
    const { lifecycle, origin, ...rest } = data;
    text = JSON.stringify(rest);
  }
  console.log(stripVTControlCharacters(chunk(typeof text === "string" ? text : JSON.stringify(text), offset)));
}

// Keep rows before the next scroll can recycle their DOM nodes.
async function collect(selector, scroll, limit) {
  const root = scroll ? document.querySelector(scroll) : document.scrollingElement;
  if (!root) return { code: 1, error: "Scroll container missing." };
  const seen = new Set();
  let idle = 0;
  const end = Date.now() + 12000;
  for (let step = 0; step < 60 && Date.now() < end; step++) {
    const before = seen.size;
    for (const item of document.querySelectorAll(selector)) {
      if (!item.checkVisibility({ visibilityProperty: true })) continue;
      const value = item.innerText?.trim();
      if (value) seen.add(value);
      if (seen.size >= limit) break;
    }
    if (seen.size >= limit) break;
    const atEnd = root.scrollTop + root.clientHeight >= root.scrollHeight - 2;
    idle = atEnd && before === seen.size ? idle + 1 : 0;
    if (idle >= 3) break;
    root.scrollBy({ top: Math.max(1, Math.floor(root.clientHeight * 0.85)), behavior: "instant" });
    await new Promise(done => setTimeout(done, atEnd ? 400 : 180));
  }
  return { rows: [...seen], reason: seen.size >= limit ? "limit" : idle >= 3 ? "no new text" : "time or step limit" };
}

const allowed = new Set(
  (
    "snapshot get click dblclick hover check uncheck fill select press keyboard wait scroll " +
    "scrollintoview mouse drag screenshot frame dialog eval upload download back forward reload focus tap is find"
  ).split(" ")
);

function interact(action, args, batch, readOptions) {
  let offset = 0;
  if (["read", "brief", "take_snapshot"].includes(action) && args.at(-2) === "--offset") {
    offset = Number(args.splice(-2)[1]);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid offset.");
  }
  if (action === "brief" || action === "take_snapshot") {
    if (args.length) throw new Error("Use brief PAGE or take_snapshot PAGE.");
    return print(batch([action === "brief" ? ["snapshot", "-i"] : ["snapshot"]])[0], offset);
  }
  if (action === "read") {
    const [flag, text] = ["--until", "--until-gone"].includes(args.at(-2)) ? args.splice(-2) : [];
    const { selector, html, scoped } = readOptions(args);
    if (!flag) return report(readReady(batch, readCommand(selector, html)), offset);
    if (!text.trim()) throw new Error("Supply visible text for " + flag + ".");
    const steps = flag === "--until" && !scoped ? [["wait", "--text", text]] : [];
    const wait = flag === "--until-gone" ? { untilGone: text } : { until: scoped && text };
    return report(batch([...steps, readCommand(selector, html, wait)]).at(-1).result, offset);
  }
  if (action === "collect") {
    const selector = args.shift();
    let scroll,
      limit = 100;
    while (args.length) {
      const [key, value] = args.splice(0, 2);
      if (key === "--scroll" && value) scroll = value;
      else if (key === "--limit") limit = Number(value);
      else throw new Error("Use collect PAGE CSS [--scroll CSS] [--limit N].");
    }
    if (!selector || !Number.isInteger(limit) || limit < 1 || limit > 1000)
      throw new Error("Supply a selector and a limit of 1 to 1000.");
    const data = batch([["eval", "(" + collect + ")(..." + JSON.stringify([selector, scroll, limit]) + ")"]])[0].result;
    if (data.error || !data.rows?.length)
      throw new Error(data.error || "No visible rows matched. Inspect the current tab.");
    console.log(stripVTControlCharacters(data.rows.join("\n")));
    console.error(data.rows.length + " distinct text rows (" + data.reason + ").");
    return;
  }
  let steps = [[action, ...args]];
  if (action === "batch") {
    try {
      steps = JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, ""));
    } catch {
      throw new Error("Pipe a JSON array of command arrays to batch PAGE.");
    }
  } else if (action === "fill") {
    if (!args.length || args.length % 2) throw new Error("Use fill PAGE REF TEXT [REF TEXT ...].");
    if (new Set(args.filter((_, i) => i % 2 === 0)).size !== args.length / 2)
      throw new Error("Supply distinct fields.");
    steps = [];
    for (let i = 0; i < args.length; i += 2) steps.push(["fill", args[i], args[i + 1]]);
  } else if (action === "type") steps = [["keyboard", "inserttext", ...args]];
  else if (action === "press_key") steps = [["press", ...args]];
  else if (action === "click" && args[1] === "--read") {
    const { selector, html } = readOptions(args.slice(2));
    const probe = ["eval", "(" + extract + ")(..." + JSON.stringify([selector, html, true]) + ")"];
    const [before, , after] = batch([probe, ["click", args[0]], probe]);
    if (!after.result.pending && (!before.result.value || before.result.value !== after.result.value)) {
      return report(after.result, 0);
    }
    return report(batch([readCommand(selector, html, null, before.result.value)])[0].result, 0);
  } else if (action === "click" && args[1] === "--until") {
    if (args.length !== 3 || !args[2].trim()) throw new Error("Supply distinctive completion text.");
    const present = batch([["eval", "(" + hasCompletion + ")(" + JSON.stringify(args[2]) + ")"]])[0].result;
    if (present !== false) throw new Error("Result already present or unknown. Skipped the click.");
    steps = [
      ["click", args[0]],
      ["wait", "--fn", "(" + hasCompletion + ")(" + JSON.stringify(args[2]) + ")"],
    ];
  }
  if (
    !Array.isArray(steps) ||
    !steps.length ||
    steps.length > 256 ||
    steps.some(
      step =>
        !Array.isArray(step) ||
        !allowed.has(step[0]) ||
        step.some(a => typeof a !== "string") ||
        (step[0] === "get" &&
          !["text", "html", "title", "url", "count", "box", "styles", "attr", "value"].includes(step[1]))
    )
  ) {
    throw new Error("Use 1 to 256 page actions as arrays of strings. Manage tabs and sessions separately.");
  }
  for (const data of batch(steps)) print(data);
}

module.exports = { interact, print, readCommand, readReady };
