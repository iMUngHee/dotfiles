// Runs inside a shown screen. It swaps the parts and reports where things are; the board draws on top.
(() => {
  const root = document.documentElement, still = root.hasAttribute("data-board-image");
  let mode = "use", pins = [], fix = 0, step = -1, raf = 0, looks = {}, sets = {};
  const own = new Map();
  const post = message => parent.postMessage({ board: 1, ...message }, "*");
  const rectOf = el => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };
  const textOf = el => (el.innerText ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
  function selectorFor(el) {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && n !== root; n = n.parentElement) {
      if (n.id) { parts.unshift("#" + CSS.escape(n.id)); break; }
      const same = [...n.parentElement.children].filter(c => c.tagName === n.tagName);
      parts.unshift(n.tagName.toLowerCase() + (same.length > 1 ? `:nth-of-type(${same.indexOf(n) + 1})` : ""));
    }
    return parts.join(" > ") || "html";
  }
  const find = selector => { try { return document.querySelector(selector); } catch { return null; } };
  const parts = () => [...document.querySelectorAll("[data-part]")];
  const optionsOf = part => [...part.children].filter(c => c.hasAttribute("data-option"));
  const marked = () => (fix ? [...document.querySelectorAll(`[data-fix~="${fix}"]`)].filter(el => el.getClientRects().length) : []);
  function report() {
    raf = 0;
    post({ type: "places", fix,
      pins: pins.map(p => { const el = find(p.selector); if (!el?.getClientRects().length) return { id: p.id }; const r = rectOf(el); return { id: p.id, x: r[0] + p.ox * r[2], y: r[1] + p.oy * r[3] }; }),
      fixed: marked().map(rectOf),
      parts: parts().map(p => ({ name: p.dataset.part, options: optionsOf(p).length, rect: rectOf(p) })) });
  }
  const soon = () => { raf ||= requestAnimationFrame(report); };
  const share = (at, start, size) => (size ? Math.min(1, Math.max(0, (at - start) / size)) : 0.5);
  function pick(el, x, y, type = "pick") {
    const r = el.getBoundingClientRect(), part = el.closest("[data-part]")?.dataset.part;
    post({ type, at: { x, y }, place: { selector: selectorFor(el), element: textOf(el), part, ox: share(x, r.left, r.width), oy: share(y, r.top, r.height) } });
  }
  const stops = () => [...document.body.querySelectorAll("*")].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden"
    && (/^(BUTTON|A|IMG|INPUT|SELECT|TEXTAREA|H[1-6])$/.test(el.tagName) || [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())));
  // An answer may set a custom property or an attribute of the root; without it the screen is as drawn.
  const readKey = key => (key.startsWith("--") ? root.style.getPropertyValue(key) || null : root.getAttribute(key));
  function setKey(key, value) {
    if (key.startsWith("--")) root.style.setProperty(key, value ?? "");
    else if (value === null) root.removeAttribute(key);
    else root.setAttribute(key, value);
  }
  const looksOf = () => new Map([...document.body.querySelectorAll("*")].map(el => { const s = getComputedStyle(el); return [el, [...rectOf(el), s.color, s.backgroundColor, s.borderColor, s.boxShadow, s.font, s.opacity].join()]; }));
  let was = null;
  // The innermost elements that look or stand different are what the answer changed; what holds them only grew.
  function changed() {
    const before = was, moved = [...looksOf()].filter(([el, look]) => before.get(el) !== look).map(([el]) => el), outer = new Set();
    was = null;
    for (const el of moved) for (let up = el.parentElement; up && !outer.has(up); up = up.parentElement) outer.add(up);
    const inner = moved.filter(el => !outer.has(el) && el.getClientRects().length);
    if (!inner.length) return;
    const top = inner.reduce((a, b) => (rectOf(b)[1] < rectOf(a)[1] ? b : a)), [, y, , h] = rectOf(top);
    if (y + h < 0 || y > innerHeight) top.scrollIntoView({ block: "center" });
    const rects = inner.map(rectOf), edge = (pick, of) => pick(...rects.map(of)), x = edge(Math.min, r => r[0]), at = edge(Math.min, r => r[1]);
    post({ type: "changed", rect: [x, at, edge(Math.max, r => r[0] + r[2]) - x, edge(Math.max, r => r[1] + r[3]) - at] });
  }
  function setAll(next) {
    // The wait lets the screen's own transitions end.
    if (mode !== "look" && !was && JSON.stringify(next) !== JSON.stringify(sets)) { was = looksOf(); setTimeout(changed, 250); }
    for (const key of new Set([...Object.keys(sets), ...Object.keys(next)])) {
      if (next[key] === sets[key]) continue;
      if (!own.has(key)) own.set(key, readKey(key));
      setKey(key, next[key] ?? own.get(key));
    }
    sets = next;
  }
  addEventListener("message", e => {
    const d = e.data;
    if (e.source !== parent || d?.board !== 1) return;
    if (d.type === "state") {
      const arrived = d.fix !== fix;
      ({ mode, pins, fix, looks } = d);
      setAll(d.sets);
      root.style.cursor = mode === "point" ? "crosshair" : "";
      if (mode !== "point") { step = -1; post({ type: "hover", rect: null }); }
      for (const p of parts()) optionsOf(p).forEach((o, i) => { o.hidden = i !== (looks[p.dataset.part] ?? 0); });
      if (arrived) marked()[0]?.scrollIntoView({ block: "center" });
      soon();
    } else if (d.type === "step") {
      const all = stops();
      if (!all.length) return;
      step = step < 0 && d.by < 0 ? all.length - 1 : (step + d.by + all.length) % all.length;
      all[step].scrollIntoView({ block: "nearest" });
      post({ type: "hover", rect: rectOf(all[step]) });
    } else if (d.type === "pickStep") {
      const el = stops()[step];
      if (!el) return;
      const r = el.getBoundingClientRect();
      pick(el, r.left + Math.min(r.width / 2, 30), r.top + r.height / 2);
    }
  });
  const target = e => (e.target instanceof Element ? e.target : root);
  addEventListener("pointermove", e => { if (mode === "point" && !still) post({ type: "hover", rect: rectOf(target(e)) }); }, true);
  root.addEventListener("pointerleave", () => post({ type: "hover", rect: null }));
  for (const type of ["pointerdown", "mousedown", "submit"]) addEventListener(type, e => { if (mode === "point") { e.preventDefault(); e.stopPropagation(); } }, true);
  // A press the screen has no use for may be the owner trying to say something there.
  const isIdle = e => !target(e).closest("a,button,input,select,textarea,label,summary,[role],[onclick],[tabindex],[contenteditable]")
    && getComputedStyle(target(e)).cursor !== "pointer" && getSelection().isCollapsed;
  // A picture has nothing of its own to click, so a click there always means the place.
  addEventListener("click", e => {
    if (mode === "look") return;
    if (mode === "use" && !still) return void (isIdle(e) && pick(target(e), e.clientX, e.clientY, "idle"));
    e.preventDefault(); e.stopPropagation();
    pick(target(e), e.clientX, e.clientY);
  }, true);
  addEventListener("contextmenu", e => { if (mode === "use" && !e.defaultPrevented) { e.preventDefault(); pick(target(e), e.clientX, e.clientY); } });
  // While the screen is in use its keys are its own, except those it leaves alone.
  addEventListener("keydown", e => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.code === "Tab" || e.target.closest?.("input,textarea,select,[contenteditable]")) return;
    if (mode !== "point" && !/^(Key[CB]|Escape)$/.test(e.code)) return;
    e.preventDefault();
    post({ type: "press", code: e.code });
  });
  addEventListener("scroll", soon, { capture: true, passive: true });
  addEventListener("resize", soon);
  new ResizeObserver(soon).observe(root);
  // The board may start listening after this screen has loaded.
  let tries = 0;
  const hello = () => post({ type: "ready" });
  hello();
  const timer = setInterval(() => (++tries > 8 ? clearInterval(timer) : hello()), 200);
})();
