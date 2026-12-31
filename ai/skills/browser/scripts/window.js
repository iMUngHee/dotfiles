// Gives the tabs an agent opens in a personal browser a window of their own, inside the user's profile.
//
// agent-browser opens tabs in the window the user touched last, and its own `window new` starts without the user's
// sign-ins. The browser protocol can create a window but cannot name the window of a later tab. So the window starts
// with a page whose link opens a tab beside it, and that page stays as the way back into the window.
const { Transform } = require("node:stream");

const link = "about:blank#agent";
// The user sees this page. hypr/hyprland.lua matches the title to open the window without taking focus.
const home =
  "data:text/html;charset=utf-8," +
  encodeURIComponent(
    '<!doctype html><html lang="ko"><title>에이전트 창</title><style>:root{color-scheme:light dark}' +
      "body{font:18px/1.7 system-ui;min-height:100vh;margin:0;display:grid;place-content:center;text-align:center}" +
      "</style><h1>에이전트 창</h1><p>에이전트가 여는 탭은 이 창에 모입니다.<br>다 보셨으면 창을 닫으셔도 됩니다.</p>" +
      '<p><a href="' +
      link +
      '" target="_blank" rel="noopener">새 탭</a></p>'
  );

// Length of the masked frame at the start of the buffer, or 0 while its header is incomplete. RFC 6455, section 5.2.
function frameLength(buffer) {
  if (buffer.length < 2) return 0;
  const short = buffer[1] & 127;
  const header = short === 127 ? 14 : short === 126 ? 8 : 6;
  if (buffer.length < header) return 0;
  return header + (short === 127 ? Number(buffer.readBigUInt64BE(2)) : short === 126 ? buffer.readUInt16BE(2) : short);
}

// Passes a client's frames to the browser unchanged and can ask for the window between two of its messages.
class ClientFrames extends Transform {
  #rest = Buffer.alloc(0);
  #inside = false;
  #asked = false;

  openWindow() {
    this.#asked = true;
    this.#ask();
  }

  #ask() {
    if (!this.#asked || this.#inside || this.#rest.length) return;
    this.#asked = false;
    // The client counts its commands from 1 and ignores an answer to a number it never used.
    const command = {
      id: 2 ** 31 - 1,
      method: "Target.createTarget",
      params: { url: home, newWindow: true, background: true },
    };
    const text = Buffer.from(JSON.stringify(command));
    const frame = Buffer.alloc(8 + text.length);
    // One whole text message with a 16-bit length. An all-zero mask leaves the text as it is.
    frame.writeUInt16BE(0x81fe);
    frame.writeUInt16BE(text.length, 2);
    text.copy(frame, 8);
    this.push(frame);
  }

  _transform(chunk, _, done) {
    this.#rest = Buffer.concat([this.#rest, chunk]);
    for (let size; (size = frameLength(this.#rest)) && size <= this.#rest.length; ) {
      if (!(this.#rest[0] & 8)) this.#inside = !(this.#rest[0] & 128);
      this.push(this.#rest.subarray(0, size));
      this.#rest = this.#rest.subarray(size);
    }
    this.#ask();
    done();
  }
}

const isHome = tab => tab.url === home;

async function appear(tabs, matches) {
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 50))) {
    const tab = tabs().find(matches);
    if (tab) return tab;
  }
  throw new Error("The browser did not open a tab in the agent window. Ask the user to look at the browser.");
}

// `gate` is the address of the process that holds the approved connection, see approval.js.
async function newTab(gate, invoke, tabs, select) {
  let start = tabs().find(isHome);
  if (!start) {
    await fetch(gate, { method: "POST" });
    start = await appear(tabs, isHome);
  }
  const before = new Set(tabs().map(tab => tab.targetId));
  select(start);
  invoke(["click", "a"]);
  const page = await appear(tabs, tab => tab.url === link && !before.has(tab.targetId));
  select(page);
  return page;
}

function closeHome(invoke) {
  for (const tab of invoke(["tab", "list"]).tabs.filter(isHome)) invoke(["tab", "close", tab.targetId]);
}

module.exports = { ClientFrames, closeHome, newTab };
