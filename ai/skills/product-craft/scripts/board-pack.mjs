// Turns a screen file and everything it refers to into one HTML document, so a round can be
// kept, compared with later ones and sent as a single file.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";

export class BoardError extends Error {
  constructor(message, code = 2) {
    super(message);
    this.code = code;
  }
}

const TYPES = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".avif": "image/avif", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf",
  ".mp4": "video/mp4", ".webm": "video/webm",
};
const IMAGE = /\.(png|jpe?g|webp|gif|avif|svg)$/i;
const HTML = /\.html?$/i;
const asset = name => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
const bridge = asset("board-bridge.js");
// More questions than this in one round would make answering a task of its own.
const MOST_QUESTIONS = 3;

// Only what sits in the board directory may end up in the page, dotfiles excluded.
export function fileInside(dir, path) {
  const root = realpathSync(dir);
  let real;
  try {
    real = realpathSync(isAbsolute(path) ? path : join(root, path));
  } catch {
    throw new BoardError(`${path}: no such file in ${dir}`);
  }
  const inside = relative(root, real);
  if (inside.startsWith("..") || isAbsolute(inside) || inside.split(sep).some(part => part.startsWith("."))) {
    throw new BoardError(`${path}: copy it into ${dir} first; only files in there, without dot segments, are shown`);
  }
  if (!statSync(real).isFile()) throw new BoardError(`${path}: not a file`);
  return real;
}

const isLocal = ref => ref !== "" && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref);

function inliner(dir) {
  const missing = new Set();
  const read = (ref, from, encoding) => {
    if (!isLocal(ref)) return undefined;
    const path = decodeURI(ref.replace(/[?#].*$/, ""));
    try {
      const file = fileInside(dir, path.startsWith("/") ? path.slice(1) : join(dirname(from), path));
      return { file, body: readFileSync(file, encoding) };
    } catch (error) {
      if (!(error instanceof BoardError)) throw error;
      missing.add(ref);
      return undefined;
    }
  };
  const dataUri = (ref, from) => {
    const found = read(ref, from);
    return found && `data:${TYPES[extname(found.file).toLowerCase()] ?? "application/octet-stream"};base64,${found.body.toString("base64")}`;
  };
  const css = (text, from) => text
    .replace(/@import\s+(?:url\()?["']?([^"')\s;]+)["']?\)?[^;]*;/gi, (whole, ref) => {
      const found = read(ref, from, "utf8");
      return found ? css(found.body, found.file) : whole;
    })
    .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (whole, _quote, ref) => {
      const uri = dataUri(ref, from);
      return uri ? `url("${uri}")` : whole;
    });
  const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))?.slice(1).find(v => v !== undefined);
  const html = (text, from) => text
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy[^>]*>/gi, "")
    .replace(/<link\b[^>]*>/gi, tag => {
      if (!/\srel\s*=\s*["']?stylesheet/i.test(tag)) return tag;
      const found = read(attribute(tag, "href") ?? "", from, "utf8");
      return found ? `<style>${css(found.body, found.file).replace(/<\/style/gi, "<\\/style")}</style>` : tag;
    })
    .replace(/<script\b([^>]*\ssrc\s*=[^>]*)>\s*<\/script>/gi, (tag, attributes) => {
      const found = read(attribute(tag, "src") ?? "", from, "utf8");
      return found ? `<script${attributes.replace(/\ssrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, "")}>${found.body.replace(/<\/script/gi, "<\\/script")}</script>` : tag;
    })
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, open, body, close) => open + css(body, from) + close)
    .replace(/<(?:img|source|video|audio|input|image)\b[^>]*>/gi, tag => tag.replace(/(\s(?:src|poster|href|xlink:href)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, (whole, start, a, b, c) => {
      const uri = dataUri(a ?? b ?? c, from);
      return uri ? `${start}"${uri}"` : whole;
    }))
    .replace(/(\sstyle\s*=\s*")([^"]*url\([^"]*)(")/gi, (_, open, body, close) => open + css(body, from).replace(/"/g, "'") + close);
  return { html, dataUri, missing };
}

/** Puts the bridge as early as the document allows, so it runs before the screen's own scripts but knows the root element's attributes. */
export function withBridge(html) {
  const tag = `<script>${bridge}</script>`;
  const anchor = [/<head\b[^>]*>/i, /<html\b[^>]*>/i, /<!doctype[^>]*>/i].map(tag => html.match(tag)).find(Boolean);
  const at = anchor ? anchor.index + anchor[0].length : 0;
  return html.slice(0, at) + tag + html.slice(at);
}

function inlined(dir, path) {
  const file = fileInside(dir, path);
  const { html, dataUri, missing } = inliner(realpathSync(dir));
  let page;
  if (HTML.test(file)) page = html(readFileSync(file, "utf8"), file);
  else if (IMAGE.test(file)) {
    const alt = basename(path, extname(path)).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
    page = `<!doctype html><html data-board-image><body style="margin:0"><img alt="${alt}" src="${dataUri(basename(file), file)}" style="display:block;width:100%">`;
  } else throw new BoardError(`${path}: neither an HTML file nor an image`);
  if (missing.size) throw new BoardError(`${path} refers to files that are not in ${dir}: ${[...missing].join(", ")}`);
  return page;
}

/** One screen file as a self-contained document that carries the bridge. */
export const packScreen = (dir, path) => withBridge(inlined(dir, path));

/** The agent's questions as a document of their own, checked against the screens they may change. */
export function packAsk(dir, path, screens) {
  const html = inlined(dir, path), questions = html.split(/<fieldset\b/i).slice(1);
  if (!questions.length || questions.length > MOST_QUESTIONS) throw new BoardError(`${path} holds ${questions.length} questions; ask one to ${MOST_QUESTIONS}, each in a <fieldset> of its own`);
  questions.forEach((question, i) => {
    if (!/<legend\b/i.test(question) || !/\s(?:name|data-order)\s*=/i.test(question)) throw new BoardError(`${path}: question ${i + 1} needs a <legend> with its words and an input with a name`);
  });
  for (const [, key] of html.matchAll(/\sdata-set\s*=\s*["']?([^"'\s>]*)/gi)) {
    if (!/^(?:--|data-)[\w-]+$/.test(key)) throw new BoardError(`${path}: data-set="${key}" must name a custom property (--gap) or a data attribute (data-density)`);
    if (!screens.some(s => s.files.some(f => f.url || f.html.includes(key)))) throw new BoardError(`${path}: no screen uses ${key}, so answering would change nothing`);
  }
  return { count: questions.length, live: /\sdata-set\s*=/i.test(html), html: `<!doctype html><meta charset="utf-8"><style>${asset("board-colors.css")}${asset("board-ask.css")}</style>${html}<script>${asset("board-ask.js")}</script>` };
}

/** The numbers of the earlier remarks a screen says it acted upon: data-fix="1 3". */
export function fixesIn(html) {
  return [...html.matchAll(/\sdata-fix\s*=\s*(?:"([^"]*)"|'([^']*)'|(\d+))/gi)].flatMap(m => (m[1] ?? m[2] ?? m[3]).split(/\s+/).map(Number));
}

/** The pixel size of a PNG, which says how wide a screenshot is meant to be. */
export function pngSize(dir, path) {
  const head = readFileSync(fileInside(dir, path)).subarray(0, 24);
  return head.length === 24 && head.toString("latin1", 1, 4) === "PNG" ? { w: head.readUInt32BE(16), h: head.readUInt32BE(20) } : undefined;
}
