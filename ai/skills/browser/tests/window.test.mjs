import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
const { ClientFrames } = createRequire(import.meta.url)("../scripts/window.js");
const { approve, held } = createRequire(import.meta.url)("../scripts/approval.js");

function frame(text, { opcode = 1, final = true } = {}) {
  const mask = Buffer.from([1, 2, 3, 4]);
  const payload = Buffer.from(text).map((byte, i) => byte ^ mask[i % 4]);
  const head = Buffer.alloc(payload.length > 65535 ? 10 : payload.length > 125 ? 4 : 2);
  head[0] = (final ? 128 : 0) | opcode;
  if (head.length === 2) head[1] = 128 | payload.length;
  if (head.length === 4) head.writeUInt16BE(payload.length, 2);
  if (head.length === 10) head.writeBigUInt64BE(BigInt(payload.length), 2);
  if (head.length > 2) head[1] = 128 | (head.length === 4 ? 126 : 127);
  return Buffer.concat([head, mask, payload]);
}

// Reads whole messages back, as the browser does.
function messages(bytes) {
  const found = [];
  for (let at = 0, text = ""; at < bytes.length; ) {
    const short = bytes[at + 1] & 127;
    const size = short === 127 ? Number(bytes.readBigUInt64BE(at + 2)) : short === 126 ? bytes.readUInt16BE(at + 2) : short;
    const start = at + (short === 127 ? 10 : short === 126 ? 4 : 2) + 4;
    const mask = bytes.subarray(start - 4, start);
    const payload = Buffer.from(bytes.subarray(start, start + size)).map((byte, i) => byte ^ mask[i % 4]);
    assert.equal(payload.length, size);
    const opcode = bytes[at] & 15;
    if (opcode & 8) found.push("control");
    else {
      assert.equal(opcode === 0, text !== "", "a message must not start inside another one");
      text += payload;
      if (bytes[at] & 128) {
        found.push(text);
        text = "";
      }
    }
    at = start + size;
  }
  return found;
}

const sent = [
  frame("short"),
  frame("m".repeat(300)),
  frame("first half, ", { final: false }),
  frame("", { opcode: 9 }),
  frame("second half", { opcode: 0 }),
  frame("l".repeat(70000)),
  frame("last"),
];
const texts = ["short", "m".repeat(300), "control", "first half, second half", "l".repeat(70000), "last"];

function pass(chunks, askBefore) {
  const frames = new ClientFrames();
  const out = [];
  frames.on("data", data => out.push(data));
  chunks.forEach((chunk, i) => {
    if (i === askBefore) frames.openWindow();
    frames.write(chunk);
  });
  if (askBefore === chunks.length) frames.openWindow();
  return new Promise(resolve => frames.end(() => resolve(Buffer.concat(out))));
}

test("a client's frames reach the browser unchanged however they are cut", async () => {
  const bytes = Buffer.concat(sent);
  for (const size of [1, 7, 4096, bytes.length]) {
    const chunks = [];
    for (let at = 0; at < bytes.length; at += size) chunks.push(bytes.subarray(at, at + size));
    assert.ok((await pass(chunks)).equals(bytes), "cut every " + size + " bytes");
  }
});

test("the request for the window goes between two messages, never into one", async () => {
  const bytes = Buffer.concat(sent.map((part, i) => (i === 5 ? frame("l".repeat(200)) : part)));
  const expected = texts.map(text => (text.startsWith("ll") ? "l".repeat(200) : text));
  const chunks = [...bytes].map(byte => Buffer.from([byte]));
  for (let at = 0; at <= chunks.length; at++) {
    const found = messages(await pass(chunks, at));
    const asked = found.filter(text => text.includes("Target.createTarget"));
    assert.equal(asked.length, 1);
    const { method, params } = JSON.parse(asked[0]);
    assert.equal(method, "Target.createTarget");
    assert.equal(params.newWindow, true);
    assert.deepEqual(
      found.filter(text => text !== asked[0]),
      expected
    );
  }
});

test("the approved connection takes one client and only the request for the window", async t => {
  let received = Buffer.alloc(0);
  const browser = createServer(socket => {
    socket.on("error", () => {});
    socket.once("data", () => {
      socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
      socket.on("data", data => (received = Buffer.concat([received, data])));
    });
  });
  browser.listen(0, "127.0.0.1");
  await once(browser, "listening");
  t.after(() => browser.close());
  const { address, holder } = await approve("ws://127.0.0.1:" + browser.address().port + "/devtools/browser/x");
  const url = new URL(address.replace("ws:", "http:"));
  const ask = async (path, method = "POST") => (await fetch(url.origin + path, { method })).status;
  const sockets = [];
  t.after(() => sockets.forEach(socket => socket.destroy()));
  const connect = () =>
    new Promise(resolve => {
      const headers = { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": "eA==" };
      request({ host: url.hostname, port: url.port, path: url.pathname, headers, agent: false })
        .on("upgrade", (_, socket) => resolve(sockets[sockets.push(socket) - 1]))
        .on("error", () => resolve(undefined))
        .end();
    });
  assert.equal(await ask(url.pathname), 404, "nobody is connected yet");
  const client = await connect();
  client.on("error", () => {});
  assert.equal(await connect(), undefined, "a second client must be refused");
  assert.equal(await ask("/devtools/browser/guess"), 404);
  assert.equal(await ask(url.pathname + "?"), 404);
  assert.equal(await ask(url.pathname, "GET"), 404);
  assert.equal(received.length, 0);
  assert.equal(await ask(url.pathname), 204);
  client.write(frame(JSON.stringify({ id: 1, method: "Page.enable" })));
  for (let i = 0; messages(received).length < 2 && i < 50; i++) await delay(20);
  assert.deepEqual(
    messages(received).map(text => JSON.parse(text).method),
    ["Target.createTarget", "Page.enable"]
  );
  assert.ok(held(holder));
  client.destroy();
  for (let i = 0; held(holder) && i < 50; i++) await delay(100);
  assert.equal(held(holder), false, "the approval ends with its client");
});
