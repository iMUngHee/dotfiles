const B = window.BOARD, LIVE = B.live;
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const { aria = {}, ...rest } = props, node = Object.assign(document.createElement(tag), rest);
  if (tag === "button") node.type = "button";
  for (const [k, v] of Object.entries(aria)) node.setAttribute(k === "role" ? k : `aria-${k}`, v);
  node.append(...kids.filter(kid => kid !== null && kid !== undefined && kid !== false));
  return node;
};
const letter = i => String.fromCharCode(65 + i);
const SHOTS = 5, UNDO = 5, NAMES = 6, THUMB = 64, WIDE = 150;
const MOD = /Mac|iP/.test(navigator.platform) ? "⌘" : "Ctrl";

// ---- what the owner has said and chosen, kept until it is sent
const KEPT = `board:${B.id}`;
const local = { get: () => { try { return JSON.parse(localStorage.getItem(KEPT)); } catch { return null; } }, set: v => { try { localStorage.setItem(KEPT, JSON.stringify(v)); } catch { /* a page without storage still works */ } } };
const S = { screen: 0, looks: {}, says: [], still: [], answers: [], text: "", ...(LIVE ? B.draft : local.get()) };
if (!B.screens[S.screen]) S.screen = 0;
S.says = S.says.filter(q => B.screens[q.screen] || !q.place);
S.still = S.still.filter(n => B.past.some(p => p.n === n));
if (!B.ask) S.answers = [];
let sent = B.sent ?? null, delivered = Boolean(sent), sending, left = 0, failed = null, copied = false, lost = false, port;
let open = null, fix = 0, seek = false, old = false, pointing = false, all = false, seen = [0, 0], scale = 1, spread = false, back = null;
let nextId = Math.max(0, ...S.says.map(q => q.id)) + 1;
const call = (path, body, more) => fetch(path, { method: "POST", headers: { "x-board": LIVE.token }, body: JSON.stringify(body), ...more });
// The live draft refers to pictures by key. The page and the final answer use the originals.
let pictureKeys = new Map(Object.entries(B.pictures ?? {}).map(([key, src]) => [src, key]));
if (LIVE) for (const q of S.says) {
  // Older drafts contain data URLs. A picture still uploading at close may have no data.
  q.shots = q.shots.map(key => B.pictures?.[key] ?? key).filter(src => typeof src === "string" && src.startsWith("data:image/"));
}
async function keepPictures(version, keys) {
  if (keys.size === pictureKeys.size && [...keys.keys()].every(src => pictureKeys.has(src))) return;
  pictureKeys = keys;
  const pictures = Object.fromEntries([...keys].map(([src, key]) => [key, src]));
  const reply = await call("/pictures", { ...version, pictures }).catch(() => null);
  if (!reply?.ok && keys === pictureKeys && !sent) {
    pictureKeys = new Map();
    toast("그림을 저장하지 못했습니다. 닫기 전에 다시 시도해 주세요.");
  }
}
let edit = 0;
async function keep() {
  if (!LIVE) return local.set(S);
  if (sent) return;
  const keys = new Map();
  function keyOf(src) {
    const key = pictureKeys.get(src) ?? keys.get(src) ?? crypto.randomUUID();
    keys.set(src, key);
    return key;
  }
  const version = { round: B.n, page: performance.timeOrigin, edit: ++edit };
  const says = S.says.map(q => ({ ...q, shots: q.shots.map(keyOf) }));
  const draft = { ...S, says, ...version };
  const current = () => !sent && draft.edit === edit;
  // Closing the last tab can skip pagehide. Start the text request before any large upload.
  const saving = call("/draft", draft, { keepalive: true }).catch(() => {
    if (current()) return call("/draft", draft).catch(() => null);
  });
  keepPictures(version, keys);
  const reply = await saving;
  if (current() && !reply?.ok) toast("초안을 저장하지 못했습니다. 닫기 전에 적은 내용을 복사해 주세요.");
}

// Redrawing replaces the buttons, so the one in use is found again by its `hold`.
const refocus = node => (node?.isConnected ? node : [...document.querySelectorAll("button, #sent h2")].find(b => b.hold && b.hold === node?.hold))?.focus({ preventScroll: true });
function holding(redraw) {
  const held = document.activeElement;
  redraw();
  if (held?.hold && !held.isConnected) refocus(held);
}

// ---- the shown screen: one frame for each whole-screen look, and one for the previous round
const screens = B.screens.map((s, i) => ({ ...s, i, frames: [] }));
const now = () => screens[S.screen];
const looksOf = s => (S.looks[s.name] ??= {});
const partsOf = s => (looksOf(s).parts ??= {});
const whole = s => looksOf(s).whole ?? 0;
// The parts a screen offers are those of its chosen look; the looks beside it may have others.
const choicesIn = s => (s.frames[whole(s)]?.places.parts ?? []).filter(p => p.options > 1).map(({ name, options }) => ({ name, options }));
const sourceOf = (frame, file) => {
  if (!file.url) return Object.assign(frame, { srcdoc: file.html }).setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  frame.src = LIVE.addresses[file.url];
};
function build(s) {
  if (s.frames.length) return;
  s.frames.push(...s.files.map((file, k) => frame(s, file, k)));
  if (s.before) s.frames.push(frame(s, s.before));
}
function frame(s, file, k) {
  const f = el("iframe", { title: k === undefined ? `${s.name}, 고치기 전` : s.files.length > 1 ? `${s.name} ${letter(k)}` : s.name, width: s.w, height: s.h });
  sourceOf(f, file);
  Object.assign(f, { screen: s, k, places: { pins: [], fixed: [], parts: [] }, hover: null, over: el("div", { className: "over" }) });
  f.tag = k !== undefined && s.files.length > 1 ? el("button", { className: "tag", onclick: () => choose(s, k) }) : null;
  f.pane = el("div", { className: `pane${s.w <= 480 ? " phone" : ""}` }, el("div", { className: "clip" }, f), f.over, f.tag);
  $("stage").append(f.pane);
  return f;
}
const mainFrame = () => { const s = now(); return old && s.before ? s.frames.at(-1) : s.frames[whole(s)]; };
const shownFrames = () => (spread && !old ? now().frames.slice(0, now().files.length) : [mainFrame()]);
const pinsOn = f => (f.k === undefined ? [] : S.says.filter(q => q.place && q.screen === f.screen.i && (q.place.file ?? 0) === f.k).map(q => ({ id: q.id, ...q.place })));
const sets = () => Object.assign({}, ...S.answers.map(a => a.set));
function tell() {
  for (const s of screens) for (const f of s.frames) {
    f.contentWindow?.postMessage({ board: 1, type: "state", mode: sent || old ? "look" : pointing ? "point" : "use", looks: partsOf(s), pins: pinsOn(f), fix: s === now() && f.k !== undefined ? fix : 0, sets: f.k === undefined ? {} : sets() }, "*");
  }
}

// Whole-screen looks stand side by side when they stay readable that way; otherwise one fills the room.
const GAP = 36, TAG = 44, isNarrow = () => innerWidth <= 860;
function layout() {
  const s = now(), n = s.files.length, narrow = isNarrow(), W = $("canvas").clientWidth - (narrow ? 24 : 40), tall = s.h > s.w * 2.4;
  const H = narrow || tall ? Infinity : $("canvas").clientHeight - 40, each = Math.min(1, (W - GAP * (n - 1)) / n / s.w, (H - TAG) / s.h);
  spread = !narrow && n > 1 && each >= 0.5;
  scale = spread ? each : Math.min(1, W / s.w, H / s.h);
  if (narrow && s.w > 700) scale = Math.max(scale, 0.52);
  const shown = shownFrames(), w = s.w * scale, h = s.h * scale, top = spread ? TAG : 0;
  $("stage").style.cssText = `width:${shown.length * w + GAP * (shown.length - 1)}px;height:${h + top}px;--s:${scale}`;
  for (const x of screens) for (const f of x.frames) {
    const i = shown.indexOf(f), on = looksOf(x).whole === f.k;
    f.pane.classList.toggle("off", i < 0);
    f.pane.classList.toggle("on", spread && i >= 0 && on && f.k !== undefined);
    f.pane.style.cssText = `left:${Math.max(i, 0) * (w + GAP)}px;top:${top}px;width:${w}px;height:${h}px`;
    f.style.transform = `scale(${scale})`;
    if (f.tag) { f.tag.hidden = !spread; f.tag.textContent = on ? `${letter(f.k)}로 정함` : `${letter(f.k)}로 하기`; f.tag.setAttribute("aria-pressed", on); f.tag.disabled = Boolean(sent); }
    if (i >= 0) draw(f);
  }
  placeBubble();
}
const boxAt = (className, [x, y, w, h], pad) => el("div", { className, style: `left:${x * scale - pad}px;top:${y * scale - pad}px;width:${w * scale + pad * 2}px;height:${h * scale + pad * 2}px` });
function draw(f) {
  const s = f.screen;
  holding(() => f.over.replaceChildren(...[
    old && el("div", { className: "old", textContent: "고치기 전" }),
    ...f.places.fixed.map(r => boxAt("fixed", r, 3)),
    f.hover && pointing && boxAt("hover", f.hover, 2),
    ...(old ? [] : f.places.pins.filter(p => p.x !== undefined)).map(p => {
      const n = S.says.findIndex(q => q.id === p.id), q = S.says[n];
      return q && el("button", { className: `pin${open === p.id ? " on" : ""}`, hold: `pin ${p.id}`, textContent: n + 1, title: q.text, aria: { label: `${n + 1}번 말: ${q.text}` }, onclick: () => openSay(p.id), style: `left:${Math.min(p.x * scale, s.w * scale - 26)}px;top:${Math.max(p.y * scale, 28)}px` });
    }),
  ].filter(Boolean)));
}

// ---- looks: every part's looks are on the page, and picking one swaps it in place
const small = (s, file, thumb) => { const f = el("iframe", { tabIndex: -1, width: s.w, height: s.h, aria: { hidden: true }, thumb }); sourceOf(f, file); return f; };
const smalls = () => [...document.querySelectorAll("#looks iframe, #all iframe")];
const tellSmall = ({ contentWindow, thumb: t }) => contentWindow.postMessage({ board: 1, type: "state", mode: "look", looks: t.whole ? partsOf(t.s) : { ...partsOf(t.s), [t.part]: t.look }, pins: [], fix: 0, sets: sets() }, "*");
const looksFor = (s, group) => el("div", { className: "part" }, el("p", { textContent: group.name }),
  el("div", { className: "opts", aria: { role: "radiogroup", label: group.name } }, ...Array.from({ length: group.options }, (_, k) =>
    el("button", { className: "opt", group, look: k, aria: { role: "radio", label: `${group.name} ${letter(k)}` }, onclick: () => choose(s, k, group.whole ? undefined : group.name) },
      el("span", { className: "look" }, small(s, s.files[group.whole ? k : whole(s)], { s, part: group.name, look: k, whole: group.whole })),
      el("b", { textContent: letter(k) })))));
function renderLooks() {
  const s = now(), parts = all ? [] : choicesIn(s);
  const groups = [...(s.files.length > 1 && !spread && !all ? [{ name: "시안 고르기", options: s.files.length, whole: true }] : []), ...parts];
  $("looks").inert = Boolean(sent);
  const sig = JSON.stringify([s.i, groups]);
  if ($("looks").sig !== sig) {
    $("looks").sig = sig;
    $("looks").replaceChildren(...(parts.length ? [el("h2", { textContent: "부분마다 골라 보세요" })] : []), ...groups.map(group => looksFor(s, group)));
  }
  for (const b of $("looks").querySelectorAll(".opt")) {
    // The first look of a part is what the owner sees until they choose; a candidate is nothing until then.
    const chosen = b.group.whole ? looksOf(s).whole : partsOf(s)[b.group.name] ?? 0;
    b.setAttribute("aria-checked", chosen === b.look);
    b.tabIndex = (chosen ?? 0) === b.look ? 0 : -1;
  }
}
// A look's own area, at a size where its shape can be told, cut to that area alone.
function cut(f, parts) {
  const t = f.thumb, r = t.whole ? [0, 0, t.s.w, t.s.h] : parts.find(p => p.name === t.part)?.rect;
  if (!r) return;
  const k = Math.min(0.4, Math.max(THUMB / r[3], 0.15)), opts = f.closest(".opts");
  opts.wide = Math.max(opts.wide ?? 56, Math.min(WIDE, r[2] * k));
  for (const b of opts.children) b.style.width = `${opts.wide}px`;
  f.style.clipPath = `inset(${r[1]}px ${t.s.w - r[0] - r[2]}px ${t.s.h - r[1] - r[3]}px ${r[0]}px)`;
  f.style.transform = `translate(${-r[0] * k + Math.max(0, (opts.wide - r[2] * k) / 2)}px, ${-r[1] * k + Math.max(0, (THUMB - r[3] * k) / 2)}px) scale(${k})`;
}
function choose(s, k, part) {
  if (part) partsOf(s)[part] = k; else looksOf(s).whole = k;
  closeBubble();
  render();
}

// ---- every screen at once, for when there are many
const fixedOn = (p, i) => p.at.includes(i);
function renderAll() {
  $("all").hidden = !all; $("stage").hidden = all;
  if (!all) return;
  if (!$("all").children.length) $("all").append(...screens.map(s => {
    const k = Math.min(240 / s.w, 300 / s.h);
    return el("button", { className: "each", onclick: () => { show(s.i); $("screens").querySelector('[aria-current="true"]').focus(); } }, el("span", { className: "mini", style: `width:${s.w * k}px;height:${s.h * k}px;--k:${k}` }, small(s, s.files[whole(s)], { s, whole: true, still: true })), el("b", { textContent: s.name }), el("i", { textContent: "고침" }));
  }));
  [...$("all").children].forEach((each, i) => { each.lastChild.hidden = !B.past.some(p => (!fix || p.n === fix) && fixedOn(p, i)); });
}
function overview(on) {
  if (all) seen = [$("canvas").scrollTop, scrollY];
  closeBubble();
  all = on; old = pointing = false;
  render();
  if (on) { $("canvas").scrollTop = seen[0]; scrollTo(0, seen[1]); }
}
function show(i) {
  S.screen = i; seek = fix > 0;
  overview(false);
}
function showFix(n, i) { fix = n; show(i); }

// ---- what the owner says
const pending = () => $("text").value.trim();
/** "1) a 2) b" is how people list things in one go; each becomes a remark of its own. */
function split(text) {
  const marks = [];
  for (const m of text.matchAll(/(?:^|\s)(\d{1,2})[).]\s*(?=\S)/g)) if (Number(m[1]) === marks.length + 1) marks.push(m);
  if (marks.length < 2) return [text];
  return [text.slice(0, marks[0].index), ...marks.map((m, i) => text.slice(m.index + m[0].length, marks[i + 1]?.index))].map(t => t.trim()).filter(Boolean);
}
// What is written beside all the screens at once belongs to none of them.
const here = () => (all ? null : S.screen);
const nameOf = q => screens[q.screen]?.name ?? "모든 화면";
const whereIs = q => [screens.length > 1 && nameOf(q), q.place?.part, q.place?.element].filter(Boolean).join(" · ");
const addSay = more => { const q = { id: nextId++, screen: here(), text: "", shots: [], ...more }; S.says.push(q); return q; };
function takeText() {
  const text = pending();
  if (!text) return;
  $("text").value = S.text = "";
  for (const one of split(text)) addSay({ text: one, screen: S.at === undefined ? here() : S.at });
}
function openSay(id) {
  if (sent) return;
  const from = document.activeElement;
  if (open !== null && open !== id) closeBubble();
  const q = S.says.find(x => x.id === id);
  if (!q) return;
  back = from;
  S.screen = q.screen ?? S.screen;
  const { part, look = 0 } = q.place ?? {};
  if (part && (partsOf(now())[part] ?? 0) !== look) partsOf(now())[part] = look;
  open = id; old = all = false;
  $("bubbleText").value = q.text;
  $("bubble").hidden = false;
  render();
  $("bubbleText").focus();
}
const isBlank = q => !q.text.trim() && !q.shots.length;
function closeBubble() {
  if (open === null) return;
  const q = S.says.find(x => x.id === open);
  open = null; $("bubble").hidden = true;
  if (q && isBlank(q)) S.says = S.says.filter(x => x !== q);
  render();
  if (back?.tagName !== "IFRAME" && back !== document.body) refocus(back);
}
function removeSay(id) {
  const i = S.says.findIndex(q => q.id === id), [q] = S.says.splice(i, 1);
  if (open === id) { open = null; $("bubble").hidden = true; }
  render();
  const rest = document.querySelectorAll("#says .x");
  rest[Math.min(i, rest.length - 1)]?.focus();
  if (!isBlank(q)) toast(`${i + 1}번 말을 지웠습니다.`, "되돌리기", () => { S.says.splice(i, 0, q); render(); });
}
function placeBubble() {
  if (open === null || isNarrow()) return;
  const f = shownFrames().find(x => x.places.pins.some(p => p.id === open)), p = f?.places.pins.find(x => x.id === open), b = $("bubble"), c = $("canvas").getBoundingClientRect();
  if (p?.x === undefined) { b.style.cssText = `left:${c.right - 300}px;top:${c.top + 16}px`; return; }
  const o = f.pane.getBoundingClientRect(), x = o.left + p.x * scale, y = o.top + p.y * scale;
  b.style.cssText = `left:${Math.max(8, x + 316 < c.right ? x + 34 : x - 292)}px;top:${Math.min(Math.max(c.top + 8, y - 30), c.bottom - b.offsetHeight - 8)}px`;
}
function point(on) {
  if (sent) return;
  if (on) overview(false);
  pointing = on;
  render();
}
function picked(f, d) {
  const part = d.place.part, text = pending();
  pointing = false;
  closeBubble();
  const q = addSay({ text, place: { ...d.place, file: f.k, ...(part ? { look: partsOf(f.screen)[part] ?? 0 } : {}) } });
  f.places.pins.push({ id: q.id, ...d.at });
  if (!text) return openSay(q.id);
  $("text").value = S.text = "";
  render();
}
function paste(e, onShot) {
  const file = [...(e.clipboardData?.files ?? [])].find(f => /^image\/(png|jpeg|webp|gif)$/.test(f.type));
  if (!file) return;
  e.preventDefault();
  const reader = new FileReader();
  reader.onload = () => onShot(reader.result);
  reader.readAsDataURL(file);
}
const shotsOf = q => q.shots.length > 0 && el("span", { className: "shots" }, ...q.shots.map(src => el("img", { src, alt: "붙인 그림" })));
let toastTimer;
function toast(text, label, act) {
  clearTimeout(toastTimer);
  $("toast").replaceChildren(...[text, label && el("button", { textContent: label, onclick: () => { $("toast").replaceChildren(); act(); } })].filter(Boolean));
  const leave = () => { if ($("toast").matches(":hover, :focus-within")) toastTimer = setTimeout(leave, 1000); else $("toast").replaceChildren(); };
  toastTimer = setTimeout(leave, 7000);
}

// ---- the agent's questions: a document of its own, which reports what the owner has answered
const askFrame = B.ask && el("iframe", { title: "여쭙고 싶은 것", srcdoc: B.ask.html });
if (askFrame) { askFrame.setAttribute("sandbox", "allow-scripts"); $("ask").append(askFrame); $("side").classList.add("asks"); $("askHead").textContent = `여쭙고 싶은 것 ${B.ask.count}개`; }
function answered(answers) {
  const before = sets();
  S.answers = answers;
  const next = sets(), key = Object.keys(next).find(k => next[k] !== before[k]);
  const uses = s => s.files.some(f => f.html?.includes(key));
  // What changes on another screen is worth seeing at once.
  if (key && !all && !uses(now()) && screens.some(uses)) return show(screens.find(uses).i);
  renderAnswer(); keep(); tell(); smalls().forEach(tellSmall);
}
// The place an answer changed comes into view. On a phone the end of the drawing stays above the
// questions for that, and the drawing slides to the place.
const PINNED = 0.32;
let spot = null;
const roomAbove = () => Math.max(innerHeight * PINNED, $("side").getBoundingClientRect().top);
function follow() {
  const room = roomAbove(), tall = $("canvas").offsetHeight;
  const on = isNarrow() && Boolean(B.ask?.live) && !sent && !all && room < innerHeight * 0.6 && $("ask").getBoundingClientRect().bottom > innerHeight * PINNED;
  document.body.classList.toggle("asking", on);
  if (!on) spot = null;
  const slide = spot ? tall - room + Math.max(12, (room - spot[3] * scale) / 2) - $("stage").offsetTop - spot[1] * scale : 0;
  $("canvas").style.setProperty("--top", `${Math.min(innerHeight * PINNED - tall, 0)}px`);
  $("canvas").style.setProperty("--slide", `${Math.max(Math.min(slide, tall - room), 0)}px`);
}
function reveal(f, rect) {
  const c = $("canvas"), box = c.getBoundingClientRect(), o = f.pane.getBoundingClientRect(), x = o.left + rect[0] * scale, y = o.top + rect[1] * scale;
  const end = isNarrow() ? roomAbove() : box.bottom, isSeen = y >= Math.max(0, box.top) && y + Math.min(rect[3] * scale, 60) <= end;
  if (x < box.left || x > box.right - 60) c.scrollLeft += x - box.left - 20;
  if (isSeen) return;
  if (isNarrow()) { spot = rect; follow(); } else c.scrollTop += y - box.top - 40;
}
const inWords = a => `${a.ask} → ${a.text}`;

// ---- the panel
const count = () => S.says.length + S.still.length + S.answers.length + Number(Boolean(pending()));
const undecided = () => screens.find(s => s.files.length > 1 && looksOf(s).whole === undefined);
function renderAnswer() {
  $("send").replaceChildren(...[
    S.says.length || pending() ? "적은 대로 고쳐 줘" : S.answers.length ? "답한 대로 고쳐 줘" : S.still.length ? `${S.still.length}개 다시 고쳐 줘` : screens.some(s => s.files.length > 1) ? "고른 대로 만들어 줘" : screens.length > 1 ? `${screens.length}개 모두 이대로 만들어 줘` : "이대로 만들어 줘",
    count() > 0 && el("kbd", { textContent: `${MOD} Enter` }),
  ].filter(Boolean));
  $("promise").textContent = pointing ? "걸리는 곳을 화면에서 누르세요." : "하나만 적으셔도 같은 문제는 제가 다 찾아 고칩니다.";
  $("point").replaceChildren(pointing ? "그만두기 " : "어디인지 표시 ", el("kbd", { textContent: pointing ? "Esc" : "C" }));
  $("failed").replaceChildren(...(failed ? ["보내지 못했습니다. 적으신 것은 그대로 있습니다. ", el("button", { textContent: "답 복사하기", onclick: () => copy(failed) })] : []));
}
function renderPast() {
  const fixed = B.past.filter(p => !p.skip).length;
  const news = [fixed && [`지난번에 하신 말 ${fixed}개를 고쳤습니다. `, "past"], askFrame && !sent && [`여쭙고 싶은 것 ${B.ask.count}개가 있습니다. `, "ask"]].filter(Boolean);
  $("news").hidden = !news.length || all;
  $("news").replaceChildren(...news.map(([text, to]) => el("span", {}, text, el("button", { textContent: "보기", onclick: () => $(to).scrollIntoView() }))));
  if (!B.past.length) return;
  $("past").replaceChildren(el("h2", { textContent: `지난번에 하신 말 ${B.past.length}개` }), ...B.past.map(p => {
    const again = S.still.includes(p.n), home = screens.findIndex(s => s.name === p.screen), first = fixedOn(p, home) ? home : p.at[0] ?? (home < 0 ? S.screen : home);
    return el("div", { className: `was${fix === p.n ? " on" : ""}` },
      el("button", { className: "words", hold: `past ${p.n}`, aria: { pressed: fix === p.n }, disabled: Boolean(p.skip), onclick: () => { if (fix !== p.n) return showFix(p.n, first); fix = 0; render(); } },
        el("b", { textContent: `${p.n})` }), el("q", { id: `past${p.n}`, textContent: p.ask ? inWords(p) : p.text }), p.skip ? el("i", { className: "skip", textContent: `고치지 않음: ${p.skip}` }) : el("span", { textContent: p.did }), p.also && el("i", { textContent: `같은 문제: ${p.also}` })),
      el("div", { className: "next" }, screens.length > 1 && p.at.length > 0 && el("p", { className: "at" }, "고친 화면", ...p.at.slice(0, NAMES).map(i => el("button", { textContent: screens[i].name, hold: `past ${p.n} on ${i}`, aria: { current: fix === p.n && i === S.screen && !all }, onclick: () => showFix(p.n, i) })),
        p.at.length > NAMES && el("button", { textContent: `외 ${p.at.length - NAMES}개`, hold: `past ${p.n} all`, onclick: () => { fix = p.n; overview(true); } })),
      el("button", { className: `chip${again ? " on" : ""}`, hold: `again ${p.n}`, textContent: again ? "다시 고칩니다" : "다시 고쳐 줘", aria: { describedby: `past${p.n}` }, disabled: Boolean(sent), onclick: () => { S.still = again ? S.still.filter(n => n !== p.n) : [...S.still, p.n].sort((a, b) => a - b); render(); } })));
  }));
}
function renderSent() {
  $("ask").hidden = Boolean(sent) || !askFrame; $("answer").hidden = Boolean(sent); $("sent").hidden = !sent; $("side").classList.toggle("after", Boolean(sent));
  if (!sent) return;
  const byHand = !port && (!LIVE || lost) && !B.sent, open = sent === "fix" && undecided();
  const next = {
    go: "이대로 만듭니다. 더 하실 일이 없습니다.",
    fix: S.says.length || S.still.length ? "적으신 것을 고치고, 같은 문제가 있는 다른 곳도 찾아 함께 고칩니다." : "답하신 대로 고칩니다.",
    none: "이번 안은 버리고, 서로 많이 다른 안을 새로 그려 오겠습니다. 이유는 안 적으셔도 됩니다.",
  }[sent];
  $("sent").replaceChildren(...[
    el("h2", { tabIndex: -1, hold: "sent", textContent: port ? "Discord에서 보내기를 누르시면 끝납니다" : byHand ? "아직 안 보냈습니다" : delivered ? "보냈습니다" : "곧 보냅니다" }),
    byHand ? el("p", { textContent: copied ? "복사했습니다. 대화창에 붙여 넣으시면 끝납니다." : "복사해서 대화창에 붙여 넣으시면 끝납니다." })
      : !port && el("p", { textContent: [next, sent !== "go" && "새 그림은 이 창에 바로 뜹니다."].filter(Boolean).join(" ") }),
    open && el("p", { textContent: `‘${open.name}’은 아직 고르지 않으셔서 다음에 다시 여쭙겠습니다.` }),
    byHand && el("button", { className: "main", hold: "copy", textContent: copied ? "다시 복사하기" : "답 복사하기", onclick: () => copy(sent) }),
    !delivered && el("button", { id: "undo", hold: "undo", onclick: undo }, "되돌리기", sending && el("span", { textContent: left, aria: { hidden: true } })),
  ].filter(Boolean));
}
function renderSays() {
  // Until they are sent the answers show in the questions themselves.
  const answers = sent ? S.answers : [], total = S.says.length + answers.length;
  $("saysHead").hidden = !total;
  $("saysHead").textContent = `${sent ? "이번에 하신 말" : "아직 보내지 않은 말"} ${total}개`;
  $("says").replaceChildren(...S.says.map((q, i) => el("li", {}, el("b", { textContent: `${i + 1})` }),
    el("button", { className: "words", hold: `say ${q.id}`, disabled: Boolean(sent), onclick: () => openSay(q.id) }, whereIs(q) && el("small", { textContent: whereIs(q) }), q.text || "…", shotsOf(q)),
    !sent && el("button", { className: "x", textContent: "×", aria: { label: `${i + 1}번 말 지우기` }, onclick: () => removeSay(q.id) }))), ...answers.map((a, i) => el("li", {}, el("b", { textContent: `${S.says.length + i + 1})` }), el("div", { className: "words" }, el("small", { textContent: a.ask }), a.text))));
  const q = S.says.find(x => x.id === open);
  if (q) $("bubbleDelete").textContent = isBlank(q) ? "취소" : "지우기";
}
function renderTop() {
  const s = now(), rest = screens.length - B.lead;
  $("title").textContent = B.title; document.title = `${B.title} · 시안`;
  $("screens").hidden = screens.length < 2;
  $("screens").replaceChildren(...screens.filter(x => x.i < B.lead || x === s).map(x => el("button", { textContent: x.name, hold: `screen ${x.i}`, aria: { current: x === s && !all }, onclick: () => show(x.i) })));
  $("lead").hidden = !rest;
  $("lead").replaceChildren(all ? `화면 ${screens.length}개 전부입니다.` : `화면 ${screens.length}개 중 대표 ${B.lead}개입니다. 하신 말씀은 나머지 ${rest}개에도 똑같이 고칩니다.`,
    el("button", { textContent: all ? "대표 화면으로" : "모두 보기", hold: "overview", onclick: () => overview(!all) }));
  $("flip").hidden = !s.before || all;
  $("flip").replaceChildren(old ? "고친 화면 보기 " : "고치기 전 보기 ", el("kbd", { textContent: "B" }));
  $("flip").classList.toggle("on", old);
}
function render(save = true) {
  if (save) keep();
  build(now());
  document.body.classList.toggle("point", pointing);
  holding(() => { renderTop(); renderAll(); renderAnswer(); renderPast(); renderSent(); renderSays(); });
  if (!all) layout();
  renderLooks();
  follow();
  tell();
}

// ---- sending: a short while to take it back, then it is the round's one answer
function answer() {
  return { kind: sent, ...(sent === "none" ? {} : { looks: S.looks }), still: S.still, says: S.says.map(({ text, screen, shots, place }) => ({ text, screen, shots, place })), answers: S.answers };
}
function answerText(kind) {
  const chosen = kind === "none" ? [] : screens.flatMap(s => {
    const { whole, parts = {} } = looksOf(s);
    return [whole !== undefined && `${s.name} ${letter(whole)}`, ...Object.entries(parts).map(([part, k]) => `${screens.length > 1 ? `${s.name} ` : ""}${part} ${letter(k)}`)];
  }).filter(Boolean);
  return [{ go: "이대로 만들어 줘", fix: S.says.length || !S.answers.length ? "적은 대로 고쳐 줘" : "답한 대로 고쳐 줘", none: "전체적으로 별로" }[kind], chosen.length && `고른 모양: ${chosen.join(", ")}`,
    ...[...B.past.filter(p => S.still.includes(p.n)).map(p => `다시 고쳐 줘: ${p.ask ? inWords(p) : p.text}`), ...S.says.map(q => `${whereIs(q) ? `[${whereIs(q)}] ` : ""}${q.text}`), ...S.answers.map(inWords)].map((t, i) => `${i + 1}) ${t}`)].filter(Boolean).join("\n");
}
function send(kind) {
  const said = count();
  closeBubble();
  if (kind !== "none" && !count()) {
    // The button promised to fix what is written, and closing an empty note left nothing.
    if (said) return;
    const open = undecided();
    if (open) { show(open.i); scrollTo({ top: 0 }); return toast(`‘${open.name}’은 어느 쪽으로 할지 먼저 골라 주세요.`); }
    kind = "go";
  }
  takeText();
  $("toast").replaceChildren();
  sent = kind; pointing = old = copied = false; failed = null;
  if (port) port.postMessage({ draft: answerText(kind) });
  else if (LIVE && !lost) {
    left = UNDO;
    sending = setInterval(() => { left -= 1; if (left) $("undo").lastChild.textContent = left; else deliver(); }, 1000);
  }
  render();
  scrollTo({ top: 0 });
  $("sent").querySelector("h2").focus();
}
function undo() { clearInterval(sending); sending = undefined; sent = null; render(); $("text").focus(); }
async function deliver(more) {
  clearInterval(sending);
  sending = undefined;
  try {
    const reply = await call("/answer", { round: B.n, ...answer() }, more);
    if (!reply.ok && reply.status !== 409) throw new Error(await reply.text());
    delivered = true;
    if (sent === "go") events.close();
  } catch {
    failed = sent;
    sent = null;
  }
  render();
}
async function copy(kind) {
  const text = answerText(kind);
  try { await navigator.clipboard.writeText(text); } catch {
    const box = el("textarea", { value: text });
    document.body.append(box); box.select(); document.execCommand("copy"); box.remove();
  }
  copied = true;
  if (!sent) toast("복사했습니다. 대화창에 붙여 넣어 주세요.");
  render();
}
addEventListener("pagehide", () => { if (sending) deliver({ keepalive: true }); });
const events = LIVE && sent !== "go" && new EventSource(`/events?t=${LIVE.token}`);
if (events) {
  let gone;
  events.onmessage = () => location.reload();
  events.onopen = () => { clearTimeout(gone); if (lost) { lost = false; render(); } };
  events.onerror = () => { clearTimeout(gone); gone = setTimeout(() => { if (delivered) return; lost = true; toast("창의 연결이 끊겼습니다. 답은 복사해서 보내실 수 있습니다."); render(); }, 5000); };
}

// ---- keys and buttons. Keys go by their place on the keyboard, which a Korean input method leaves alone.
function press(code) {
  if (code === "Escape") {
    if (open !== null) closeBubble();
    else if (pointing || old || fix) { pointing = old = false; fix = 0; render(); }
    else if (all) overview(false);
    return true;
  }
  if (sent) return false;
  if (code === "KeyC") point(!pointing);
  else if (code === "KeyB" && now().before && !all) $("flip").click();
  else if (pointing && /^(Arrow(Down|Right|Up|Left)|Key[JK])$/.test(code)) mainFrame().contentWindow.postMessage({ board: 1, type: "step", by: /Down|Right|KeyJ/.test(code) ? 1 : -1 }, "*");
  else if (pointing && code === "Enter") mainFrame().contentWindow.postMessage({ board: 1, type: "pickStep" }, "*");
  else return false;
  return true;
}
addEventListener("keydown", e => {
  if (e.isComposing || e.altKey) return;
  if (e.code === "Escape") return void press(e.code);
  if (e.ctrlKey || e.metaKey) {
    if (e.code === "Enter" && count() && !sent) { e.preventDefault(); send("fix"); }
    return;
  }
  if (e.target.closest("textarea")) return;
  const opt = e.target.closest(".opt");
  if (opt && /^Arrow/.test(e.code)) {
    e.preventDefault();
    const every = [...opt.parentElement.children], next = every[(every.indexOf(opt) + (/Left|Up/.test(e.code) ? -1 : 1) + every.length) % every.length];
    next.click();
    return next.focus();
  }
  if (!pointing && e.code === "Enter") return;
  if (press(e.code)) e.preventDefault();
});
const enter = act => e => {
  if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.isComposing) return;
  e.preventDefault();
  act();
};
$("text").value = S.text;
// What is written belongs to the screen it was begun on, wherever the owner looks before sending.
$("text").oninput = () => { if (!S.text) S.at = here(); S.text = $("text").value; renderAnswer(); keep(); };
$("text").onkeydown = enter(() => { takeText(); render(); });
$("text").onpaste = e => paste(e, src => { addSay({ text: pending() || "이런 느낌", shots: [src] }); $("text").value = S.text = ""; render(); });
$("bubbleText").oninput = e => { const q = S.says.find(x => x.id === open); if (q) { q.text = e.target.value; renderSays(); keep(); } };
$("bubbleText").onkeydown = enter(closeBubble);
$("bubbleText").onpaste = e => paste(e, src => { const q = S.says.find(x => x.id === open); if (q.shots.length < SHOTS) q.shots.push(src); render(); });
$("bubbleOk").onclick = closeBubble;
$("bubbleDelete").onclick = () => removeSay(open);
$("point").onclick = () => point(!pointing);
$("flip").onclick = () => { old = !old; closeBubble(); render(); };
$("send").onclick = () => send("fix");
$("none").onclick = () => send("none");

addEventListener("message", e => {
  // Inside a Discord web view the answer goes back as text that the owner confirms there.
  if (e.source === parent && e.ports[0] && !port) { port = e.ports[0]; port.postMessage({ ready: true }); return; }
  const d = e.data;
  if (d?.board !== 1) return;
  if (askFrame && e.source === askFrame.contentWindow) {
    if (d.type === "ready") e.source.postMessage({ board: 1, type: "fill", answers: S.answers }, "*");
    else if (d.type === "size") askFrame.height = d.h;
    else if (d.type === "answers" && !sent) answered(d.answers);
    else if (d.type === "press" && d.code !== "Enter") press(d.code);
    else if (d.type === "press" && count() && !sent) send("fix");
    return;
  }
  const t = smalls().find(f => f.contentWindow === e.source);
  if (t) {
    if (d.type === "ready") tellSmall(t);
    if (d.type === "places" && !t.thumb.still) cut(t, d.parts);
    return;
  }
  const s = now(), f = s.frames.find(x => x.contentWindow === e.source);
  if (!f) return;
  if (d.type === "ready") tell();
  else if (!shownFrames().includes(f)) return;
  else if (d.type === "press") press(d.code);
  else if (d.type === "pick" && !sent && !old) picked(f, d);
  else if (d.type === "idle" && !sent && !old) {
    if (open !== null) closeBubble();
    else toast("여기에 하실 말이 있으세요?", "적기", () => picked(f, d));
  } else if (d.type === "changed") reveal(f, d.rect);
  else if (d.type === "hover") { f.hover = d.rect; draw(f); }
  else if (d.type === "places") {
    const before = JSON.stringify(choicesIn(s));
    f.places = d;
    if (JSON.stringify(choicesIn(s)) !== before) renderLooks();
    draw(f); placeBubble();
    if (seek && d.fix === fix && d.fixed.length) { seek = false; document.body.classList.remove("asking"); f.over.querySelector(".fixed").scrollIntoView({ block: "center" }); }
  }
});
$("canvas").addEventListener("scroll", placeBubble);
addEventListener("scroll", follow, { passive: true });
new ResizeObserver(() => { if (!all) { layout(); renderLooks(); } follow(); }).observe($("canvas"));
// On a phone the answer is fixed over the page, which leaves room for exactly its height.
const bar = new ResizeObserver(() => document.documentElement.style.setProperty("--bar", `${(sent ? $("sent") : $("answer")).offsetHeight}px`));
bar.observe($("answer")); bar.observe($("sent"));
render(false);
