// Serves the newest round of one board directory to this computer only, in a process that
// outlives the agent's command, and hands every new round to the window already open.
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { openSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { BoardError } from "./board-pack.mjs";
import { openLive } from "./board-live.mjs";
import { lastRound, load, pageOf, save, saveAnswer, statePath } from "./board-rounds.mjs";

const STATE = "server.json";
const BODY_LIMIT = 40 * 1024 * 1024;
const QUIET_LIMIT = 12 * 60 * 60 * 1000;
// Screens inherit this policy; https lets a drawing use a web font or a picture.
const POLICY = "default-src 'none'; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; "
  + "font-src data: https:; media-src data: blob: https:; connect-src 'self'; frame-src http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const equal = (a, b) => typeof a === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function bodyOf(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > BODY_LIMIT) throw new BoardError("too large", 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new BoardError("not JSON");
  }
}

export async function serve(dir) {
  const token = randomBytes(24).toString("hex"), tabs = new Set();
  let own, apps = [], heard = Date.now();
  const addresses = new Map();
  async function follow() {
    const round = load(dir, `round-${lastRound(dir)}.json`);
    const wanted = new Set(round.screens.flatMap(s => s.files.map(f => f.url).filter(Boolean)));
    for (const url of wanted) {
      if (addresses.has(url)) continue;
      const app = await openLive(url);
      apps.push(app);
      addresses.set(url, app.url);
    }
  }
  function page() {
    const n = lastRound(dir);
    return pageOf(dir, n, { token, addresses: Object.fromEntries(addresses) });
  }
  function draftWriter(file) {
    let latest;
    return async (req, res) => {
      const { round, page, edit, ...draft } = await bodyOf(req);
      if (!Number.isSafeInteger(round) || !Number.isFinite(page) || !Number.isSafeInteger(edit)) throw new BoardError("invalid draft");
      if (round !== lastRound(dir) || load(dir, `answer-${round}.json`)) throw new BoardError("round closed", 409);
      if (latest?.page === page && edit <= latest.edit) throw new BoardError("stale draft", 409);
      save(dir, file, draft);
      latest = { page, edit };
      res.writeHead(204).end();
    };
  }
  const routes = {
    "GET /": (req, res) => res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": POLICY }).end(page()),
    "GET /events": (req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" }).write("retry: 3000\n\n");
      tabs.add(res);
      req.on("close", () => tabs.delete(res));
    },
    "POST /draft": draftWriter("draft.json"),
    "POST /pictures": draftWriter("draft-pictures.json"),
    "POST /answer": async (req, res) => {
      const { round, ...answer } = await bodyOf(req);
      saveAnswer(dir, round, answer);
      res.writeHead(204).end();
    },
    "POST /round": async (req, res) => {
      await follow();
      const windows = tabs.size;
      for (const tab of tabs) tab.write("data: round\n\n");
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ windows }));
    },
    "POST /stop": (req, res) => res.writeHead(204).end(close),
  };
  const server = createServer(async (req, res) => {
    for (const [name, value] of Object.entries({ "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" })) res.setHeader(name, value);
    const url = new URL(req.url, own), route = routes[`${req.method} ${url.pathname}`];
    const from = req.headers.origin;
    if (`http://${req.headers.host}` !== own || (from !== undefined && from !== own) || !equal(req.headers["x-board"] ?? url.searchParams.get("t"), token)) return res.writeHead(403).end();
    if (!route) return res.writeHead(404).end();
    heard = Date.now();
    try {
      await route(req, res);
    } catch (error) {
      if (!(error instanceof BoardError)) console.error(error);
      if (!res.headersSent) res.writeHead(error instanceof BoardError && error.code > 99 ? error.code : 400, { "content-type": "text/plain; charset=utf-8" });
      res.end(error.message);
    }
  });
  const mine = () => load(dir, STATE)?.token === token;
  function close() {
    for (const app of apps) app.close();
    apps = [];
    if (mine()) rmSync(statePath(dir, STATE), { force: true });
    server.close();
    server.closeAllConnections();
    clearInterval(watch);
  }
  // Ends with its directory, when another server has taken over, and after half a day of silence.
  const watch = setInterval(() => {
    if (tabs.size) heard = Date.now();
    if (!mine() || Date.now() - heard > QUIET_LIMIT) close();
  }, 30_000);
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  own = `http://127.0.0.1:${server.address().port}`;
  await follow();
  save(dir, STATE, { url: own, token });
  return { url: `${own}/?t=${token}`, close };
}

export function addressOf(dir) {
  const state = load(dir, STATE);
  return state && `${state.url}/?t=${state.token}`;
}

/** Calls the running server; undefined when there is none. */
export async function ask(dir, path) {
  const state = load(dir, STATE);
  if (!state) return undefined;
  let answer;
  try {
    answer = await fetch(`${state.url}${path}`, { method: "POST", headers: { "x-board": state.token }, signal: AbortSignal.timeout(10_000) });
  } catch {
    return undefined;
  }
  if (!answer.ok) throw new BoardError(`${path}: ${answer.status} ${await answer.text()}`);
  return answer.status === 200 ? answer.json() : {};
}

/** Starts the server in its own process and waits until it answers. */
export async function start(dir) {
  rmSync(statePath(dir, STATE), { force: true });
  const log = openSync(statePath(dir, "server.log"), "a", 0o600);
  const child = spawn(process.execPath, [fileURLToPath(new URL("./board.mjs", import.meta.url)), "_serve", dir], { detached: true, stdio: ["ignore", log, log], windowsHide: true });
  let ended;
  child.once("error", error => { ended = error.message; }).once("exit", code => { ended = `exit ${code}`; });
  child.unref();
  for (let tries = 0; tries < 200; tries++) {
    if (load(dir, STATE)) return;
    if (ended) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new BoardError(`the board did not start (${ended ?? "no answer in 10 s"}); see ${statePath(dir, "server.log")}, or use: board.mjs export`);
}
