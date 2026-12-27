// Executed by macOS osascript -l JavaScript. Only the page function runs in WebKit.
function page(action, args) {
  const key = Symbol.for("browser.safari.snapshot");
  const visible = el => el.getClientRects().length && (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true }));
  const labelOf = el => el.getAttribute("aria-label") || el.labels?.[0]?.innerText || el.innerText || el.placeholder || el.title || "";
  if (action === "read") {
    const html = args[args.length - 1] === "--html";
    const nodes = document.querySelectorAll(args[0] && args[0] !== "--html" ? args[0] : "body");
    const text = Array.from(nodes).filter(visible).map(el => html ? el.innerHTML : el.innerText).join("\n").trim();
    if (!text) throw new Error("No visible content. Check the selector or refresh take_snapshot.");
    return text;
  }
  if (action === "take_snapshot") {
    const controls = document.querySelectorAll("a[href],button,input,textarea,select,[role=button],[role=link],[contenteditable=true]");
    const prefix = Math.random().toString(36).slice(2);
    const elements = new Map();
    const lines = [document.title, document.body.innerText];
    for (const el of controls) {
      if (!visible(el) || el.disabled || el.type === "hidden") continue;
      const uid = prefix + "_" + elements.size;
      const label = labelOf(el);
      const role = el.getAttribute("role") || el.tagName.toLowerCase();
      elements.set(uid, { el, label, href: el.href });
      lines.push("uid=" + uid + " " + role + " " + JSON.stringify(label));
    }
    globalThis[key] = { url: location.href, elements };
    return lines.join("\n");
  }

  // A Safari tab index can be reused. An old UID must never select a different control.
  const snapshot = globalThis[key];
  const item = snapshot?.elements.get(args[0]);
  if (!item || snapshot.url !== location.href || !item.el.isConnected || !visible(item.el) ||
      item.el.disabled || item.href !== item.el.href || item.label !== labelOf(item.el)) {
    throw new Error("Page changed. Refresh take_snapshot.");
  }
  delete globalThis[key];
  const el = item.el;
  if (action === "click") {
    el.click();
  } else if (action === "fill") {
    if (!["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.readOnly ||
        ["password", "file", "submit", "button", "radio", "checkbox"].includes(el.type)) {
      throw new Error("Cannot fill this field. Enter sensitive values in Safari.");
    }
    el.focus();
    // Controlled inputs may track writes through an instance setter.
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, args[1]);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  return "Refresh take_snapshot to verify the result.";
}

function run(argv) {
  const app = Application("Safari");
  if (argv[0] === "attach" && !app.running()) throw new Error("Safari is not running.");
  const action = argv[0] === "attach" ? "list_pages" : argv[0];
  if (action === "open") {
    if (!/^https?:\/\//i.test(argv[1])) throw new Error("Expected an HTTP URL.");
    app.activate();
    app.documents.push(app.Document({ url: argv[1] }));
    delay(0.3);
  }
  const pages = [];
  for (const win of app.windows()) {
    const tabs = win.tabs();
    for (let i = 0; i < tabs.length; i++) {
      const id = win.id() + "." + (i + 1);
      if (action !== "open" && action !== "list_pages" && id !== argv[1]) continue;
      const url = tabs[i].url();
      if (!/^https?:\/\//i.test(url)) continue;
      if (action === "open" || action === "list_pages") {
        pages.push(id + " " + url.split(/[?#]/)[0].replace(/^(https?:\/\/)[^/]*@/i, "$1"));
      } else {
        const source = "(" + page.toString() + ")(" + JSON.stringify(action) + "," + JSON.stringify(argv.slice(2)) + ")";
        return app.doJavaScript(source, { in: tabs[i] });
      }
    }
  }
  if (action === "open" || action === "list_pages") return pages.join("\n") || "No HTTP tabs yet. Retry list_pages.";
  throw new Error("Safari tab changed. Refresh list_pages.");
}
