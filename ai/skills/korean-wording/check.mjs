#!/usr/bin/env node
// Warn about listed Korean expressions in text. Only rows with check=grep are
// searched; judge rows need a reader. Exit 0 = no hits, 1 = hits (a warning,
// not a failure), 2 = usage error, unreadable input or malformed list.
//
// Uses only Node built-ins and finds wordlist.tsv beside itself, so a project
// can copy this file and the list together and run them unchanged.
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const HEADER = "expression\treplacement\tcategory\tscope\tcheck";
const HANGUL = /[가-힣]/;

// " · " separates alternatives only outside parentheses; a note in (…) may use it.
export function splitAlternatives(expression) {
  const out = [];
  let depth = 0, current = "";
  for (let i = 0; i < expression.length; i++) {
    const ch = expression[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && expression.startsWith(" · ", i)) {
      out.push(current);
      current = "";
      i += 2;
      continue;
    }
    current += ch;
  }
  out.push(current);
  return out;
}

// The comparable form of an alternative: no leading "~", no trailing note.
export function normalizeAlternative(alt) {
  return alt.replace(/^~/, "").replace(/\s*\(.*\)\s*$/, "").trim();
}

class ListError extends Error {}

function parseList(text, path) {
  const rows = [];
  let sawHeader = false;
  text.replace(/\r/g, "").split("\n").forEach((line, i) => {
    if (line === "" || line.startsWith("#")) return;
    if (!sawHeader) {
      if (line !== HEADER) throw new ListError(`${path}:${i + 1}: expected the header line "${HEADER.replace(/\t/g, "\\t")}"`);
      sawHeader = true;
      return;
    }
    const cells = line.split("\t");
    if (cells.length !== 5 || cells.some((c) => c === "")) throw new ListError(`${path}:${i + 1}: expected 5 non-empty tab-separated columns`);
    const [expression, replacement, category, scope, check] = cells;
    if (check !== "grep" && check !== "judge") throw new ListError(`${path}:${i + 1}: check must be grep or judge, got ${check}`);
    rows.push({ alternatives: splitAlternatives(expression), replacement, category, scope, check });
  });
  if (!sawHeader) throw new ListError(`${path}: no header line`);
  return rows;
}

// An allow file names list alternatives a project keeps: one per line, blank
// and # lines skipped, compared in normalized form. An entry the list does not
// have is an error, so a stale exception cannot linger unnoticed.
function parseAllow(text, path, known) {
  const allowed = new Set();
  text.replace(/\r/g, "").split("\n").forEach((line, i) => {
    const entry = line.trim();
    if (entry === "" || entry.startsWith("#")) return;
    const parts = splitAlternatives(entry);
    if (parts.length > 1) throw new ListError(`${path}:${i + 1}: one alternative per line, got ${parts.length}`);
    const normalized = normalizeAlternative(entry);
    if (!known.has(normalized)) throw new ListError(`${path}:${i + 1}: ${entry} names no alternative in the list`);
    allowed.add(normalized);
  });
  return allowed;
}

// Blank out fenced blocks, inline code spans and URLs, keeping line numbers.
function maskCode(lines) {
  const blank = (s) => " ".repeat(s.length);
  let fence = null;
  return lines.map((line) => {
    if (fence) {
      const close = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null;
      return blank(line);
    }
    const open = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    // A backtick in a backtick fence's info string makes the line an inline span.
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      fence = { char: open[1][0], length: open[1].length };
      return blank(line);
    }
    return maskSpans(line).replace(/https?:\/\/\S+/g, blank);
  });
}

function maskSpans(line) {
  let out = "", i = 0;
  while (i < line.length) {
    if (line[i] !== "`") { out += line[i++]; continue; }
    let n = 0;
    while (line[i + n] === "`") n++;
    let j = i + n, end = -1;
    while (j < line.length) {
      if (line[j] !== "`") { j++; continue; }
      let m = 0;
      while (line[j + m] === "`") m++;
      if (m === n) { end = j + m; break; }
      j += m;
    }
    if (end === -1) { out += line.slice(i, i + n); i += n; continue; }
    out += " ".repeat(end - i);
    i = end;
  }
  return out;
}

// A "~" alternative attaches to the word before it; any other alternative that
// starts with a Hangul syllable must not follow one (no match inside a word).
function matches(line, alt) {
  const attached = alt.startsWith("~");
  const literal = attached ? alt.slice(1) : alt;
  for (let i = line.indexOf(literal); i !== -1; i = line.indexOf(literal, i + 1)) {
    if (attached || !HANGUL.test(literal[0]) || i === 0 || !HANGUL.test(line[i - 1])) return true;
  }
  return false;
}

function check(text, label, rows) {
  const hits = [];
  maskCode(text.replace(/\r/g, "").split("\n")).forEach((line, i) => {
    for (const row of rows) {
      const alt = row.alternatives.find((a) => matches(line, a));
      if (alt) hits.push(`${label}:${i + 1}: ${alt} → ${row.replacement} (${row.category})`);
    }
  });
  return hits;
}

function usage(message) {
  if (message) console.error(`korean-wording: ${message}`);
  console.error("usage: check.mjs [--scope <name>]... [--list <tsv>] [--allow <file>] (<file>... | -)");
  return 2;
}

function main(argv) {
  const scopes = new Set(["global"]);
  let listPath = null, allowPath = null;
  const inputs = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--scope" || arg === "--list" || arg === "--allow") {
      const value = argv[++i];
      if (value === undefined || (arg === "--allow" && (value === "" || value.startsWith("--")))) return usage(`${arg} needs a value`);
      if (arg === "--scope") scopes.add(value);
      else if (arg === "--list") listPath = value;
      else if (allowPath !== null) return usage("--allow given more than once");
      else allowPath = value;
    } else if (arg.startsWith("--")) return usage(`unknown option ${arg}`);
    else inputs.push(arg);
  }
  if (inputs.length === 0) return usage("no input");

  const listUrl = listPath ?? new URL("wordlist.tsv", import.meta.url);
  let all;
  try {
    all = parseList(readFileSync(listUrl, "utf8"), listPath ?? "wordlist.tsv");
  } catch (e) {
    console.error(`korean-wording: ${e instanceof ListError ? e.message : `cannot read list: ${e.message}`}`);
    return 2;
  }
  let allowed = new Set();
  if (allowPath !== null) {
    let text;
    try {
      text = readFileSync(allowPath, "utf8");
    } catch (e) {
      console.error(`korean-wording: cannot read allow file ${allowPath}: ${e.message}`);
      return 2;
    }
    try {
      allowed = parseAllow(text, allowPath, new Set(all.flatMap((r) => r.alternatives.map(normalizeAlternative))));
    } catch (e) {
      if (!(e instanceof ListError)) throw e;
      console.error(`korean-wording: ${e.message}`);
      return 2;
    }
  }
  const rows = all
    .filter((r) => r.check === "grep" && scopes.has(r.scope))
    .map((r) => ({ ...r, alternatives: r.alternatives.filter((a) => !allowed.has(normalizeAlternative(a))) }))
    .filter((r) => r.alternatives.length > 0);

  const hits = [];
  for (const input of inputs) {
    let text;
    try {
      // Descriptor 0 is the only spelling of standard input Windows can open.
      text = input === "-" ? readFileSync(0, "utf8") : readFileSync(input, "utf8");
    } catch (e) {
      console.error(`korean-wording: cannot read ${input}: ${e.message}`);
      return 2;
    }
    hits.push(...check(text, input === "-" ? "<stdin>" : input, rows));
  }
  for (const hit of hits) console.log(hit);
  console.log(`korean-wording: ${hits.length} hit(s)`);
  return hits.length ? 1 : 0;
}

// Node resolves a symlinked main module to its real path, so compare real paths.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
