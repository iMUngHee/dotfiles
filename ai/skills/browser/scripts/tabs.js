const { parseArgs, stripVTControlCharacters } = require("node:util");
const { setTimeout: sleep } = require("node:timers/promises");
const { extract, chunk } = require("./read.js");

function locationFor(raw) {
  if (!URL.canParse(raw)) return "";
  const url = new URL(raw);
  return ["http:", "https:"].includes(url.protocol) ? url.origin + url.pathname.replace(/;[^/]*/g, "") : "";
}

function stateOf(node) {
  return [node.checked && "checked", node.disabled && "disabled", node.selected && "selected",
    node.pressed && "pressed", node.expanded && "expanded", node.focused && "focused",
    /^(textbox|searchbox)$/.test(node.role) && node.value && "filled"].filter(Boolean).join(" ");
}

// Compare content and multiplicity. Snapshot IDs can change when a subtree is rebuilt.
function changes(before, after) {
  const removed = new Map(), added = [], important = [], values = new Map();
  function visit(node, old, priority = false) {
    const { name, role, id, children = [] } = node;
    priority ||= /^(alert|status|dialog|heading)$/.test(role);
    if (role !== "RootWebArea" && (name || stateOf(node) || node.value !== undefined)) {
      const label = [role, name && JSON.stringify(name.replace(/\s+/g, " ")), stateOf(node),
        role === "link" && locationFor(node.url)].filter(Boolean).join(" ");
      const count = removed.get(label) || 0;
      if (old) {
        removed.set(label, count + 1);
        if (id && node.value !== undefined) values.set(id, node.value);
      } else {
        const changed = values.has(id) && values.get(id) !== node.value;
        if (count) removed.set(label, count - 1);
        if (!count || changed) {
          const line = "+ " + (id && role !== "StaticText" ? "uid=" + id + " " : "") +
            shorten(label) + (changed ? " value changed" : "");
          (priority || changed || node.focused ? important : added).push(line);
        }
      }
    }
    if (/^(textbox|searchbox)$/.test(role)) return;
    for (const child of children) {
      if (child.role !== "StaticText" || child.name !== name) visit(child, old, priority);
    }
  }
  const shorten = label => label.length > 180 ? label.slice(0,130) + "…" + label.slice(-49) : label;
  visit(before, true);
  visit(after, false);
  const gone = [...removed].filter(([,n])=>n).map(([label,n])=>"- " + shorten(label) + (n > 1 ? " ×" + n : ""));
  const lines = [...important, ...added].slice(0,20).concat(gone.slice(0,10));
  if (gone.length + important.length + added.length > lines.length) lines.push("More changes omitted. Use brief or take_snapshot.");
  return stripVTControlCharacters(lines.join("\n"));
}

function brief(root, filter, limit, custom) {
  const seen = new Set();
  const lines = [];
  let total = 0;
  function visit(node) {
    const { id, role, name = "", url, children = [] } = node;
    const label = name.replace(/\s+/g, " ").trim();
    const path = locationFor(url);
    if (id && /^(link|button|heading|menuitem|tab|checkbox|radio|textbox|searchbox|combobox|switch|option|spinbutton|iframe|slider|listbox|menuitemcheckbox|menuitemradio|date|datetime|time)$/i.test(role) &&
        (label || role !== "link")) {
      if (role !== "link" || !url || !seen.has(url)) {
        if (role === "link" && url) seen.add(url);
        total++;
        if (!filter || (label + " " + path).toLowerCase().includes(filter)) {
          lines.push(["uid=" + id, role, JSON.stringify(label), path, stateOf(node)].filter(Boolean).join(" "));
        }
      }
    }
    for (const child of children) visit(child);
  }
  visit(root);
  const count = filter && !lines.length ? "0 matched of " + total : Math.min(limit, lines.length) + "/" + lines.length;
  return [locationFor(root.url) + " (" + count + " controls and headings)",
    ...lines.slice(0, limit), ...(custom ? ["Custom controls or frames may be missing. Use take_snapshot for the full tree."] : [])].join("\n");
}

async function overview({ call, evaluate }, pageId, values) {
  const deadline = Date.now() + 3000;
  let retried = false;
  for (;;) {
    try {
      const result = await evaluate(pageId, extract, "body", false, "status");
      if (result.code !== 0 || !values) return result;
      if (!result.empty) {
        const { snapshot } = await call("take_snapshot", { pageId });
        if (!locationFor(snapshot.url)) throw new Error("Navigation failed. Check the address.");
        return { code: 0, value: brief(snapshot, values.match?.toLowerCase(), Number(values.limit), result.custom) };
      }
      if (Date.now() >= deadline) return { code: 1, error: "Page still empty after 3s. Inspect the tab again." };
    } catch (error) {
      // A redirect can destroy the execution context during this read-only probe.
      if (retried || !/^(evaluate_script|take_snapshot) failed/.test(error.message)) throw error;
      retried = true;
    }
    await sleep(250);
  }
}

function parse(action, args) {
  const summary = action === "open" || action === "brief";
  const clicking = action === "click-read" || action === "click";
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
    ...(summary ? { match: { type: "string" }, limit: { type: "string", default: "80" } } : { css: { type: "string" } }),
    ...(action === "open" ? { brief: { type: "boolean" }, show: { type: "boolean" } } : {}),
  } });
  if (action === "read-links") {
    const [source, ...links] = positionals;
    if (!/^\d+$/.test(source) || !Number.isSafeInteger(Number(source)) || !links.length || links.length > 10 ||
        links.some(uid=>!/^\d+_\d+$/.test(uid)) || new Set(links).size !== links.length) {
      throw new Error("Use read-links PAGE UID [UID ...] with 1 to 10 distinct links.");
    }
    return { items: links.map(link => ({ link })), source: Number(source), values };
  }
  const size = clicking ? 2 : 1;
  const items = [];
  if (!positionals.length || positionals.length > size * 10 || positionals.length % size ||
      summary && (!/^\d+$/.test(values.limit) || Number(values.limit) < 1 || Number(values.limit) > 1000)) {
    throw new Error(clicking ? "Provide 1 to 10 PAGE UID pairs." : "Choose 1 to 10 tabs and a summary limit from 1 to 1000.");
  }
  for (let i = 0; i < positionals.length; i += size) {
    const value = positionals[i];
    if (action === "open") {
      const url = URL.canParse(value) && new URL(value);
      if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error("Expected HTTP(S) URLs.");
      items.push({ url: url.href });
    } else {
      const uid = clicking ? positionals[i + 1] : undefined;
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) ||
          items.some(item => item.page === Number(value)) || clicking && !/^\d+_\d+$/.test(uid)) {
        throw new Error("Expected distinct page IDs and current element IDs.");
      }
      items.push({ page: Number(value), uid });
    }
  }
  return { items, values };
}

async function group(action, args, { call, evaluate }, remember) {
  const { items, source, values } = parse(action, args);
  const summary = action === "open" || action === "brief";
  if (source !== undefined) {
    const { snapshot } = await call("take_snapshot", { pageId: source });
    const links = new Map();
    function visit(node) {
      if (node.role === "link" && node.url) links.set(node.id, node.url);
      for (const child of node.children || []) visit(child);
    }
    visit(snapshot);
    // Validate the whole selection before creating tabs. Keep query strings inside the client.
    for (const item of items) {
      const href = links.get(item.link);
      const url = URL.canParse(href) && new URL(href);
      if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
        throw new Error("Expected current HTTP(S) link UIDs. Refresh brief on page " + source + ".");
      }
      item.url = url.href;
    }
  }
  if (action === "open" || source !== undefined) {
    // Page creation is exclusive in DevTools. Navigate the new tabs concurrently.
    for (const item of items) {
      try {
        const { pages } = await call("new_page", { url: "about:blank", background: true, timeout: 15000 });
        item.page = pages.find(p => p.selected).id;
        remember(item.page);
      } catch { item.error = "Could not open tab."; }
    }
  }
  const deadline = Date.now() + 3500;
  await Promise.all(items.map(async item => {
    try {
      if (item.error) return;
      if (item.url) await call("navigate_page", { pageId: item.page, type: "url", url: item.url, timeout: 3000 });
      let stale;
      if (item.uid) {
        const before = await evaluate(item.page, extract, values.css || "body", false, true);
        const { openedPages = [], navigatedToUrl, sameDocument } = await call("click", { pageId: item.page, uid: item.uid });
        for (const page of openedPages) remember(page.id);
        if (openedPages.length > 1) throw new Error("Multiple tabs opened. Inspect list_pages.");
        if (openedPages.length) item.page = openedPages[0].id;
        else if (sameDocument) stale = before.value;
        else if (!navigatedToUrl) console.error("Reading the same page " + item.page + ". Check list_pages for delayed popups.");
      }
      // Poll outside the renderer. A slow page must release the exclusive
      // evaluate_script slot between checks so that ready siblings can finish.
      let previous;
      const until = Date.now() + 8000;
      do {
        const result = summary ? await overview({ call, evaluate }, item.page, values) :
          await evaluate(item.page, extract, values.css || "body", false, true);
        if (result.code !== 0 && !result.pending) {
          item.error = result.error || (result.code === 10 ? "Login required." : "Verification required.");
          return;
        }
        if (summary) {
          item.text = result.value;
          return;
        }
        if (result.value && result.value !== stale && previous === result.value) {
          const pending = Date.now() < deadline && (await call("list_network_requests", {
            pageId: item.page, resourceTypes: ["fetch", "xhr"],
          })).networkRequests?.some(req => req.status === "pending");
          if (!pending) {
            item.text = locationFor(result.url) + "\n" + chunk(result.value);
            return;
          }
        }
        previous = result.value;
        await sleep(250);
      } while (Date.now() < until);
      item.error = stale && previous === stale ? "In-page navigation left the previous content visible. Read again without repeating the click." : "Content not ready after 8s.";
    } catch (error) { item.error = error.message; }
    finally {
      if (item.error) process.exitCode = 1;
      console.log(stripVTControlCharacters("Page " + (item.page ?? "?") + " " +
        (item.link ? "uid=" + item.link + " " : "") +
        (item.error ? "error: " + item.error + (item.url ? " (" + new URL(item.url).origin + ")" : "") : item.text)));
    }
  }));
  const failed = items.filter(item => item.error);
  if (failed.length) console.error(failed.length + " of " + items.length + " failed. " +
    stripVTControlCharacters(failed[0].error) + " See page results for details.");
  if (values.show) {
    const selected = items.find(item => !item.error);
    if (selected) await call("select_page", { pageId: selected.page, bringToFront: true });
  }
}

module.exports = { group, brief, changes, locationFor, overview };
