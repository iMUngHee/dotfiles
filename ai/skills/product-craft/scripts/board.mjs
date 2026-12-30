#!/usr/bin/env node
// Shows screens to the owner and brings back what they say. See references/interface.md, "The board".
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { BoardError } from "./board-pack.mjs";
import { addRound, lastRound, load, pageOf, statePath } from "./board-rounds.mjs";
import { addressOf, ask, serve, start } from "./board-server.mjs";

const USAGE = `board.mjs show <dir> <screen>… [--title <text>] [--fixes <file>] [--ask <file>] [--no-open]
    a screen is [name=]file[,file…][@WxH] or [name=]http://localhost:<port>/…[@WxH]
    several files are alternatives for the same screen; without a screen the last round opens again
    --ask is an HTML file with one to three questions for the owner, each a <fieldset> of inputs
board.mjs wait <dir> [--timeout <seconds>]
board.mjs export <dir> <out.html>
board.mjs stop <dir>

Exit codes: 0 done (wait prints the answer as one JSON line), 2 usage or a refused round,
3 no answer yet (run wait again), 5 the board is closed and there is no answer`;
// Discord web views opened through meolli take one file of at most this size.
const ONE_FILE = 1024 * 1024;

function read(args, valued, flags = []) {
  const plain = [], options = {};
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith("--")) { plain.push(args[i]); continue; }
    const name = args[i].slice(2);
    if (flags.includes(name)) options[name] = true;
    else if (valued.includes(name) && args[i + 1] !== undefined) options[name] = args[++i];
    else throw new BoardError(`unknown or incomplete option --${name}\n\n${USAGE}`);
  }
  if (!plain[0]) throw new BoardError(USAGE);
  return { dir: resolve(plain[0]), rest: plain.slice(1), options };
}

function openWindow(url) {
  if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return false;
  const [command, ...args] = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
  spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true }).on("error", () => {}).unref();
  return true;
}

function readFixes(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new BoardError(`${path}: ${error.message}`);
  }
}

const commands = {
  async show(args) {
    const { dir, rest, options } = read(args, ["title", "fixes", "ask"], ["no-open"]);
    if (rest.length) addRound(dir, { title: options.title, screens: rest, ask: options.ask, fixes: options.fixes && readFixes(options.fixes) });
    else if (!lastRound(dir)) throw new BoardError(`${dir} has no round yet\n\n${USAGE}`);
    let running = await ask(dir, "/round");
    if (!running) {
      await start(dir);
      running = { windows: 0 };
    }
    const url = addressOf(dir);
    const where = running.windows ? "updated the open window" : options["no-open"] ? "not opened" : openWindow(url) ? "opened" : "no display here; give the owner the address, or export";
    console.log(`board: round ${lastRound(dir)} ${where}\n${url}`);
  },
  async wait(args) {
    const { dir, options } = read(args, ["timeout"]);
    const n = lastRound(dir), until = Date.now() + Number(options.timeout ?? 540) * 1000;
    if (!n) throw new BoardError(`${dir} has no round yet`);
    if (Number.isNaN(until)) throw new BoardError("--timeout needs a number of seconds");
    for (;;) {
      const answer = load(dir, `answer-${n}.json`);
      if (answer) return console.log(JSON.stringify(answer));
      if (!existsSync(statePath(dir, "server.json"))) throw new BoardError(`round ${n} is closed without an answer; ask in the conversation, or run show again without a screen`, 5);
      if (Date.now() > until) throw new BoardError("no answer yet; run wait again", 3);
      await new Promise(done => setTimeout(done, 300));
    }
  },
  export(args) {
    const { dir, rest: [out] } = read(args, []);
    const n = lastRound(dir);
    if (!n || !out) throw new BoardError(USAGE);
    if (load(dir, `round-${n}.json`).screens.some(s => s.files.some(f => f.url))) throw new BoardError("a running app cannot be put in a file; show a saved page or a picture of it");
    const page = pageOf(dir, n), bytes = Buffer.byteLength(page);
    writeFileSync(out, page);
    console.log(`board: ${out} ${Math.ceil(bytes / 1024)}KB${bytes > ONE_FILE ? ", too large for a Discord web view (1024KB); use fewer screens or smaller pictures" : ""}`);
  },
  async stop(args) {
    const { dir } = read(args, []);
    console.log((await ask(dir, "/stop")) ? "board: stopped" : "board: was not running");
  },
  async _serve(args) {
    await serve(read(args, []).dir);
  },
};

const [name, ...args] = process.argv.slice(2);
try {
  if (!Object.hasOwn(commands, name ?? "")) throw new BoardError(USAGE);
  await commands[name](args);
} catch (error) {
  if (!(error instanceof BoardError)) throw error;
  console.error(`board: ${error.message}`);
  process.exitCode = error.code > 99 ? 2 : error.code;
}
