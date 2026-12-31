// Obtains one approved debugging connection for agent-browser.
//
// A personal browser prompts for every new connection and answers it once the user decides. agent-browser drops a
// connection after 5 seconds, which leaves a prompt without effect on screen, and every retry adds another one.
// This process asks once and waits. The daemon then takes over the approved connection through a loopback address
// with a random path that accepts a single client. The process ends together with that connection, so its PID also
// tells whether the approval still holds. A later POST to the same address only opens the agent window.
const { spawn } = require("node:child_process");
const { createHash, randomBytes, randomUUID } = require("node:crypto");
const { createServer, request } = require("node:http");
const { ClientFrames } = require("./window.js");

const approvalWait = 60000;
const approvalNotice = "Approve the connection in the browser. Waiting up to " + approvalWait / 1000 + " seconds.";

function approve(endpoint) {
  const holder = spawn(process.execPath, [__filename], {
    detached: true,
    windowsHide: true,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  return new Promise((resolve, reject) => {
    const lost = () => reject(new Error("Could not ask the browser for approval."));
    holder.once("error", lost);
    holder.once("exit", lost);
    holder.once("message", ({ address, error }) => {
      holder.disconnect();
      holder.unref();
      if (error) reject(new Error(error));
      else resolve({ address, holder: holder.pid });
    });
    // Not an argument: other local users can read a process's command line.
    holder.send(endpoint);
  });
}

function held(pid) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

function hold(endpoint) {
  const { port, pathname } = new URL(endpoint);
  let approved = false;
  const fail = error => process.send({ error }, () => process.exit(1));
  // The caller was interrupted while the prompt was open.
  process.once("disconnect", () => approved || process.exit(1));
  const timer = setTimeout(
    fail,
    approvalWait,
    "No approval within " +
      approvalWait / 1000 +
      " seconds. The prompt still on screen has no effect. Ask the user before attaching again."
  );
  const ask = request({
    host: "127.0.0.1",
    port,
    path: pathname,
    agent: false,
    headers: {
      Connection: "Upgrade",
      Upgrade: "websocket",
      "Sec-WebSocket-Version": "13",
      "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
    },
  });
  ask.once("response", ({ statusCode }) =>
    fail(
      statusCode === 403
        ? "The connection was declined in the browser. Ask the user before attaching again."
        : "The browser refused its recorded endpoint. Check remote debugging."
    )
  );
  ask.once("error", () => fail("The browser closed the connection. Check remote debugging."));
  ask.once("upgrade", (_, browser, early) => {
    approved = true;
    clearTimeout(timer);
    const path = "/devtools/browser/" + randomUUID();
    const unused = setTimeout(() => process.exit(1), 15000);
    const end = socket => socket.setNoDelay(true).on("error", () => {}).on("close", () => process.exit());
    end(browser);
    let frames;
    const server = createServer((req, res) => {
      const known = frames && req.method === "POST" && req.url === path;
      if (known) frames.openWindow();
      res.writeHead(known ? 204 : 404).end();
    });
    server.on("upgrade", (req, client, first) => {
      if (frames || req.url !== path) return client.destroy();
      clearTimeout(unused);
      frames = new ClientFrames();
      end(client);
      // RFC 6455, section 4.2.2. Neither side was offered an extension, so the frames pass through unchanged.
      const accept = createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
      client.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
          accept.digest("base64") +
          "\r\n\r\n"
      );
      client.write(early);
      frames.write(first);
      browser.pipe(client).pipe(frames).pipe(browser);
    });
    server.listen(0, "127.0.0.1", () =>
      process.send({ address: "ws://127.0.0.1:" + server.address().port + path })
    );
  });
  ask.end();
}

if (require.main === module) process.once("message", hold);

module.exports = { approvalNotice, approvalWait, approve, held };
