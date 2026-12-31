// Reads a shell command text without running it and hands over each simple
// command in it: the words after expansion, and the folder it would run in.
//
// It follows what decides where a command acts: quotes, `cd`, variables set in the
// same text, `$(...)`, `bash -c`, a script fed or named to a shell. Whatever only
// running would tell becomes UNKNOWN inside the word. Control flow is ignored, so
// every branch counts as run.
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, resolve } from "node:path";

const UNKNOWN = "\0";
const KEYWORD = /^(if|then|elif|else|while|until|do|!|\{|\}|time)$/;
const WRAPPER = /^(env|command|exec|nohup|sudo|nice|setsid|timeout|stdbuf|xargs|builtin)$/;
const SHELL = /^(ba|z|da)?sh$/;

export const known = (word) => word !== undefined && !word.includes(UNKNOWN);

// The folder after `cd to` in `dir`, null when unknown.
export const move = (dir, to) => (!known(to) ? null : isAbsolute(to) ? to : dir && resolve(dir, to));

// Calls visit(name, args, state) for each command. The state has `cwd` (null when
// unknown), `vars`, `inScript` for the text of a script file, and `shared`, one
// object for the whole text.
export function eachCommand(text, cwd, visit) {
  scan(text, { cwd, vars: {}, inScript: false, shared: {}, visit });
}

const child = (s, vars) => ({ ...s, vars: { ...s.vars, ...vars } });

function readScript(file, s) {
  const path = move(s.cwd, file);
  if (s.inScript || !path) return;
  let text = "";
  try { if (statSync(path).isFile() && statSync(path).size < 1e6) text = readFileSync(path, "utf8"); } catch {} // no such file: nothing to read
  if (/\.(ba|z)?sh$/.test(path) || /^#!.*\b(ba|z|da)?sh\b/.test(text)) scan(text, { ...child(s), inScript: true });
}

function run(words, s) {
  const set = {};
  for (let wrapped = false; ; words.shift()) {
    const [, name, value] = /^([A-Za-z_]\w*)=([^]*)$/.exec(words[0] ?? "") ?? [];
    if (name) set[name] = value;
    else if (!wrapped && words[0] === "command" && /^-p?[vV]/.test(words[1])) return; // says where the names are, runs none
    else if (WRAPPER.test(words[0])) {
      wrapped = true;
      if (words[0] === "xargs") words.push(UNKNOWN);
    } else if (!KEYWORD.test(words[0]) && !(wrapped && /^(-|\d|\{\})/.test(words[0]))) break;
  }
  if (!words.length) return void Object.assign(s.vars, set);
  const [command, ...args] = words, name = basename(command), inner = child(s, set);
  if (/^(export|local|readonly|declare)$/.test(name)) args.filter((arg) => /^\w+=/.test(arg)).forEach((arg) => run([arg], s));
  else if (name === "for") s.vars[args[0]] = args.length === 3 ? args[2] : UNKNOWN;
  else if (name === "cd" || name === "pushd") s.cwd = move(s.cwd, args.find((arg) => !/^-./.test(arg)) ?? homedir());
  else if (name === "popd") s.cwd = null;
  else if (name === "eval") scan(args.join(" "), s);
  else if (name === "source" || name === ".") readScript(args[0], inner);
  else if (SHELL.test(name)) {
    const code = args.findIndex((arg) => /^-[a-z]*c$/.test(arg)), file = args.find((arg) => !/^[-+]/.test(arg));
    if (code >= 0) scan(args[code + 1] ?? "", inner);
    else if (file) readScript(file, inner);
    else s.shared.readsInput = true;
  } else {
    s.visit(name, args, inner);
    if (command.includes("/")) readScript(command, inner);
  }
}

// Reads the expansion at text[i]. Returns its value and the index after it.
function expand(text, i, s) {
  if (text[i] === "`") {
    const end = text.indexOf("`", i + 1) + 1 || text.length;
    scan(text.slice(i + 1, end - 1), child(s));
    return [UNKNOWN, end];
  }
  if (text[i + 1] === "(") {
    const end = scan(text, child(s), i + 2, true), code = text.slice(i + 2, end - 1).trim();
    if (/^mktemp\b/.test(code)) return [`/tmp/${UNKNOWN}`, end];
    return [(/^(pwd|git rev-parse --show-toplevel)$/.test(code) && s.cwd) || UNKNOWN, end];
  }
  const [all, plain, braced, fallback] = /^\$(?:([A-Za-z_]\w*|[?$!#@*0-9-])|\{(\w+)(?::?-([\w./:@-]*))?\}|\{[^}]*\})/.exec(text.slice(i, i + 500)) ?? ["$"];
  if (all === "$") return ["$", i + 1];
  const name = plain ?? braced;
  return [(name === "PWD" ? s.cwd : s.vars[name] ?? process.env[name] ?? fallback) ?? UNKNOWN, i + all.length];
}

// Reads commands from text[i] on. Inside `$(` it stops at the closing parenthesis.
// Returns the index after what it read.
function scan(text, s, i = 0, inside = false) {
  const outer = [], heredocs = [];
  let words = [], word, isTarget = false; // of a redirection, so not an argument
  const add = (part) => { word = (word ?? "") + part; };
  const addExpansion = () => { const [value, next] = expand(text, i, s); add(value); i = next; };
  const endWord = () => {
    if (word === undefined) return;
    if (!isTarget) words.push(word);
    [word, isTarget] = [undefined, false];
  };
  const endCommand = () => { endWord(); if (words.length) run(words, s); words = []; };
  const upTo = (mark) => { const end = text.indexOf(mark, i); return end < 0 ? text.length : end; };

  while (i < text.length) {
    const c = text[i], rest = text.slice(i, i + 200);
    const [redirect, , mark] = /^(<<-?(?!<)[ \t]*['"\\]?([\w.-]+)['"]?|&>>?|<<<|<>|>>|>\||[<>]&?)/.exec(rest) ?? [];
    if (c === "\\") {
      if (text[i + 1] !== "\n") add(text[i + 1] ?? "");
      i += 2;
    } else if (c === "'") {
      i++;
      add(text.slice(i, upTo("'")));
      i = upTo("'") + 1;
    } else if (c === '"') {
      add("");
      for (i++; i < text.length && text[i] !== '"'; ) {
        if (/^\\[$`"\\\n]/.test(text.slice(i, i + 2))) { add(text[i + 1].trim()); i += 2; }
        else if (text[i] === "$" || text[i] === "`") addExpansion();
        else add(text[i++]);
      }
      i++;
    } else if (c === "$" || c === "`") addExpansion();
    else if (/^[<>]\(/.test(rest)) { add(UNKNOWN); i = scan(text, child(s), i + 2, true); }
    else if (redirect) {
      if (/^\d+$/.test(word ?? "")) word = undefined;
      endWord();
      if (mark) heredocs.push(mark);
      else isTarget = true;
      i += redirect.length;
    } else if (c === "#" && word === undefined) i = upTo("\n");
    else if (c === "\n") {
      i++;
      endCommand();
      for (const mark of heredocs.splice(0)) {
        const from = i;
        while (i < text.length && text.slice(i, upTo("\n")).replace(/^\t+/, "") !== mark) i = upTo("\n") + 1;
        if (s.shared.readsInput) scan(text.slice(from, i), child(s));
        i = upTo("\n");
      }
      s.shared.readsInput = false;
    } else if (/\s/.test(c)) { endWord(); i++; }
    else if (/[;&|()]/.test(c)) {
      endCommand();
      i++;
      if (c === "(") outer.push(s.cwd);
      else if (c === ")" && outer.length) s.cwd = outer.pop();
      else if (c === ")" && inside) return i;
    } else {
      add(word === undefined && /^~(\/|\s|$)/.test(rest) ? homedir() : c);
      i++;
    }
  }
  endCommand();
  return i;
}
