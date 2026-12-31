// What a board directory remembers in .board/: every round of screens, the owner's answer to
// each, and what they have typed but not sent.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { BoardError, fixesIn, packAsk, packScreen, pngSize } from "./board-pack.mjs";
import { liveTarget } from "./board-live.mjs";

const asset = name => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
const WINDOW = { w: 1280, h: 800 };
const IMAGE_DATA = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+=*)$/;
// With more screens than this the owner settles the direction on the first few.
const MANY = 4;
const FEW = 3;

export const statePath = (dir, name) => join(dir, ".board", name);

export function save(dir, name, value) {
  const path = statePath(dir, name);
  writeFileSync(`${path}.new`, typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value), { mode: 0o600 });
  renameSync(`${path}.new`, path);
}

export function load(dir, name) {
  try {
    return JSON.parse(readFileSync(statePath(dir, name), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw new BoardError(`${statePath(dir, name)} cannot be read: ${error.message}`);
  }
}

export function lastRound(dir) {
  if (!existsSync(join(dir, ".board"))) return 0;
  return Math.max(0, ...readdirSync(join(dir, ".board")).map(name => Number(/^round-(\d+)\.json$/.exec(name)?.[1] ?? 0)));
}

/** `[name=]file[,file…][@WxH]` or `[name=]http://localhost:port/…[@WxH]`. Several files are alternatives for one screen. */
export function parseScreen(text) {
  const [, name, rest] = /^(?:([^=/:.,]+)=)?(.+)$/s.exec(text) ?? [];
  if (!rest) throw new BoardError("a screen needs a file or an address");
  const size = /@(\d{2,5})x(\d{2,5})$/.exec(rest);
  const source = size ? rest.slice(0, size.index) : rest;
  const live = /^https?:/i.test(source);
  return {
    name: name?.trim(), live, sources: live ? [source] : source.split(",").filter(Boolean),
    size: size ? { w: Number(size[1]), h: Number(size[2]) } : undefined,
  };
}

function readScreen(dir, text) {
  const { name, live, sources, size } = parseScreen(text);
  if (live) return { name: name ?? liveTarget(sources[0]).host, ...(size ?? WINDOW), files: [{ url: liveTarget(sources[0]).href }] };
  return {
    name: name ?? basename(sources[0], extname(sources[0])),
    ...(size ?? pngSize(dir, sources[0]) ?? WINDOW),
    files: sources.map(path => ({ html: packScreen(dir, path) })),
  };
}

const digest = files => createHash("sha256").update(JSON.stringify(files)).digest("hex");

// Every remark comes back with what became of it, so that none is dropped in silence.
function account(words, fixes) {
  if (!Array.isArray(fixes)) throw new BoardError(`the owner said ${words.length} thing(s); pass --fixes <file> with [{"say": 1, "did": "…", "also": "…"}]`);
  const text = value => (typeof value === "string" ? value.trim() : "");
  const missing = [];
  const past = words.map(word => {
    const fix = fixes.find(f => f?.say === word.n) ?? {};
    const skip = text(fix.skip), did = text(fix.did), also = text(fix.also);
    if (!skip && !did) missing.push(`${word.n}) "${word.text}": what you did ("did") or why not ("skip")`);
    // An answer to a question is about what was asked; only a remark stands for other places too.
    else if (!skip && !also && !word.ask) missing.push(`${word.n}) "${word.text}": where else you found and fixed the same problem ("also"); look at every screen, and say so when there was none`);
    return { n: word.n, text: word.text, screen: word.screen, ask: word.ask, ...(skip ? { skip } : { did, also }) };
  });
  if (missing.length) throw new BoardError(`--fixes is incomplete:\n  ${missing.join("\n  ")}`);
  return past;
}

export function addRound(dir, { title, screens: texts, fixes, ask: questions }) {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new BoardError(`${dir}: no such directory`);
  const screens = texts.map(text => readScreen(dir, text));
  const twice = screens.find((s, i) => screens.findIndex(o => o.name === s.name) !== i);
  if (twice) throw new BoardError(`two screens are called "${twice.name}"; name them: list=a.html detail=b.html`);
  const ask = questions && packAsk(dir, questions, screens);
  const n = lastRound(dir) + 1, last = load(dir, `round-${n - 1}.json`), answer = load(dir, `answer-${n - 1}.json`);
  const same = last && digest(last.screens.map(s => s.files)) === digest(screens.map(s => s.files)) && screens.every(s => s.files.every(f => f.html));
  if (same && answer && answer.kind !== "go") throw new BoardError("nothing on these screens has changed since the owner answered");
  const words = answer?.says ?? [];
  const past = words.length ? account(words, fixes) : answer ? [] : (last?.past ?? []);
  if (last && answer?.kind !== "none") {
    for (const screen of screens) {
      const old = last.screens.find(s => s.name === screen.name && s.w === screen.w);
      const before = old?.files[answer?.looks?.[screen.name]?.whole ?? 0]?.html;
      if (before && !screen.files.some(f => f.html === before)) screen.before = { html: before };
    }
  }
  mkdirSync(join(dir, ".board"), { recursive: true, mode: 0o700 });
  save(dir, ".gitignore", "*\n");
  save(dir, `round-${n}.json`, { n, title: title ?? last?.title ?? basename(dir), screens, past, ask });
  return n;
}

/** The whole board as one HTML document. `live` holds what only a served page has. */
export function pageOf(dir, n, live) {
  const round = load(dir, `round-${n}.json`);
  if (!round) throw new BoardError(`${dir} has no round ${n}`);
  const config = {
    ...round,
    // The screens on which each earlier remark was acted upon, by their marks.
    past: round.past.map(p => ({ ...p, at: round.screens.flatMap((s, i) => (s.files.some(f => fixesIn(f.html ?? "").includes(p.n)) ? [i] : [])) })),
    id: digest([round.screens, round.ask]).slice(0, 12),
    lead: round.screens.length > MANY ? FEW : round.screens.length,
    draft: live ? load(dir, "draft.json") : undefined,
    pictures: live ? load(dir, "draft-pictures.json")?.pictures : undefined,
    sent: live ? load(dir, `answer-${n}.json`)?.kind : undefined,
    live,
  };
  const json = JSON.stringify(config).replace(/</g, "\\u003c");
  return asset("board-page.html").replace("/*CSS*/", () => asset("board-colors.css") + asset("board-page.css")).replace('"CONFIG"', () => json).replace("/*JS*/", () => asset("board-page.js"));
}

const isObject = value => typeof value === "object" && value !== null && !Array.isArray(value);
const words = (value, limit) => (typeof value === "string" ? value.trim().slice(0, limit) : "");
const share = value => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5);

/** Checks what the page sent and stores it as the round's one answer. */
export function saveAnswer(dir, n, body) {
  const round = load(dir, `round-${n}.json`);
  if (!round || !isObject(body)) throw new BoardError("not an answer");
  if (existsSync(statePath(dir, `answer-${n}.json`))) throw new BoardError(`round ${n} is already answered`, 409);
  const { kind } = body;
  const still = round.past.filter(p => Array.isArray(body.still) && body.still.includes(p.n)).map(({ text, screen, ask }) => ({ text, screen, ask, again: true }));
  const said = (Array.isArray(body.says) ? body.says : []).slice(0, 500).map((say, i) => readSay(dir, n, round, say, i)).filter(Boolean);
  const replies = (round.ask && Array.isArray(body.answers) ? body.answers : []).slice(0, 50).map(readReply).filter(Boolean);
  const says = [...still, ...said, ...replies].map((say, i) => ({ n: i + 1, ...say }));
  if (kind === "go" ? says.length : kind === "fix" ? !says.length : kind !== "none") throw new BoardError("the answer contradicts itself");
  // A rejected drawing has no chosen looks, whatever was selected on the page at that moment.
  const answer = { round: n, kind, ...(kind === "none" ? {} : { looks: readLooks(round, body.looks) }), says };
  save(dir, `answer-${n}.json`, answer);
  rmSync(statePath(dir, "draft.json"), { force: true });
  rmSync(statePath(dir, "draft-pictures.json"), { force: true });
  return answer;
}

// The answer to a question is a remark that carries what was asked and the value chosen.
function readReply(reply) {
  if (!isObject(reply)) return undefined;
  const text = words(reply.text, 5000), one = value => (Number.isFinite(value) ? value : words(value, 5000));
  return text ? { text, ask: words(reply.ask, 500), name: words(reply.name, 100), value: Array.isArray(reply.value) ? reply.value.slice(0, 50).map(one) : one(reply.value) } : undefined;
}

function readSay(dir, n, round, say, i) {
  if (!isObject(say)) return undefined;
  const shots = (Array.isArray(say.shots) ? say.shots : []).slice(0, 10).map((uri, k) => {
    const [, type, data] = IMAGE_DATA.exec(uri) ?? [];
    if (!type) return undefined;
    const name = `said-${n}-${i + 1}-${k + 1}.${type}`;
    save(dir, name, Buffer.from(data, "base64"));
    return statePath(dir, name);
  }).filter(Boolean);
  const text = words(say.text, 5000);
  if (!text && !shots.length) return undefined;
  const screen = round.screens[say.screen];
  const place = isObject(say.place) && screen && {
    selector: words(say.place.selector, 1000), element: words(say.place.element, 200),
    ...(say.place.part ? { part: words(say.place.part, 100) } : {}),
    ...(screen.files.length > 1 ? { whole: Number(say.place.file) || 0 } : {}),
    ox: share(say.place.ox), oy: share(say.place.oy),
  };
  return { text, ...(screen ? { screen: screen.name } : {}), ...(place ? { place } : {}), ...(shots.length ? { shots } : {}) };
}

// { "screen name": { whole: 1, parts: { "part name": 2 } } }, counted from 0 like the files and data-option.
function readLooks(round, looks) {
  const read = {};
  for (const screen of round.screens) {
    const chosen = isObject(looks) ? looks[screen.name] : undefined;
    if (!isObject(chosen)) continue;
    const whole = screen.files[chosen.whole] ? { whole: chosen.whole } : {};
    const parts = Object.fromEntries(Object.entries(isObject(chosen.parts) ? chosen.parts : {}).filter(([, k]) => Number.isInteger(k) && k >= 0).slice(0, 50).map(([part, k]) => [part.slice(0, 100), k]));
    read[screen.name] = { ...whole, ...(Object.keys(parts).length ? { parts } : {}) };
  }
  return read;
}
