// Shows an app that is already running on this computer: passes its pages through on another
// port and adds the bridge to them, so places in the real app can be pointed at.
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { BoardError, withBridge } from "./board-pack.mjs";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
// These would keep the app out of the board's frame or the bridge out of the app.
const DROPPED = ["content-security-policy", "content-security-policy-report-only", "x-frame-options", "content-length"];

export function liveTarget(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new BoardError(`${text}: not an address`);
  }
  if (url.protocol !== "http:" || !LOOPBACK.has(url.hostname)) throw new BoardError(`${text}: only http addresses of this computer can be shown`);
  return url;
}

/** Resolves with the address to frame and a close function. */
export async function openLive(text) {
  const target = liveTarget(text);
  const host = target.hostname.replace(/^\[|\]$/g, "");
  const port = Number(target.port || 80);
  let own;
  const onward = headers => {
    const sent = { ...headers, host: target.host, "accept-encoding": "identity" };
    if (sent.origin === own) sent.origin = target.origin;
    if (sent.referer?.startsWith(own)) sent.referer = target.origin + sent.referer.slice(own.length);
    return sent;
  };
  const server = createServer((req, res) => {
    if (`http://${req.headers.host}` !== own) return res.writeHead(403).end();
    const up = request({ host, port, method: req.method, path: req.url, headers: onward(req.headers) }, answer => {
      const headers = { ...answer.headers };
      if (headers.location?.startsWith(target.origin)) headers.location = own + headers.location.slice(target.origin.length);
      if (!/^text\/html/i.test(headers["content-type"] ?? "")) {
        delete headers["x-frame-options"];
        res.writeHead(answer.statusCode, headers);
        return void answer.pipe(res);
      }
      for (const name of DROPPED) delete headers[name];
      const chunks = [];
      answer.on("data", chunk => chunks.push(chunk));
      answer.on("end", () => res.writeHead(answer.statusCode, headers).end(withBridge(Buffer.concat(chunks).toString("utf8"))));
    });
    up.on("error", error => {
      if (res.headersSent) return res.destroy();
      res.writeHead(502, { "content-type": "text/plain; charset=utf-8" }).end(`${target.origin}에 연결하지 못했습니다: ${error.message}`);
    });
    req.pipe(up);
  });
  // Development servers push changes over a WebSocket.
  server.on("upgrade", (req, socket, head) => {
    if (`http://${req.headers.host}` !== own) return socket.destroy();
    const up = connect(port, host, () => {
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(onward(req.headers)).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
      up.write(head);
      up.pipe(socket).pipe(up);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  own = `http://127.0.0.1:${server.address().port}`;
  return { url: own + target.pathname + target.search, close: () => { server.close(); server.closeAllConnections(); } };
}
