import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../browser.js", import.meta.url));
const dir = await mkdtemp(join(tmpdir(), "browser-live-"));
const hits = [];
const server = createServer(async (req, res) => {
  res.setHeader("Content-Type", "text/html");
  if (req.url === "/slow") await sleep(5000);
  if (req.url.startsWith("/hit/")) {
    hits.push(Number(req.url.slice(5)));
    return res.end();
  }
  res.end(`<style>body{margin:0}button{width:100px;height:50px}</style>
    <button id="a">A</button><button id="b">B</button><output></output>
    <canvas width="200" height="60" style="display:block"></canvas>
    <script>
      const log = document.querySelector("output");
      document.onclick = event => {
        if (!event.isTrusted) return;
        log.textContent += event.target.id || event.target.tagName;
        if (location.pathname === "/reload") location.reload();
        if (location.pathname === "/dialog") alert("Paused");
        if (location.pathname === "/popup") window.open("/other");
        if (location.pathname === "/push") history.pushState({}, "", "/step2");
      };
      document.onkeydown = event => { if(event.isTrusted) log.textContent += event.key; };
      const ctx = document.querySelector("canvas").getContext("2d");
      ctx.fillStyle = "red"; ctx.fillRect(100,0,100,60);
      if (location.pathname === "/animate") {
        ctx.canvas.width = 1024;
        ctx.canvas.height = 700;
        ctx.fillStyle = "red";
        const pixels = ctx.createImageData(64, 64);
        const colors = new Uint32Array(pixels.data.buffer);
        function draw() {
          for (let i = 0; i < colors.length; i++) colors[i] = 0xff000000 | Math.random() * 0xffffff;
          ctx.putImageData(pixels, 0, 60);
          ctx.fillRect(100, 0, 100, 60);
          requestAnimationFrame(draw);
        }
        draw();
      }
      if (location.pathname === "/freeze-key") onkeyup = () => { for (;;) {} };
      if (location.pathname === "/series") {
        let round = 0, start;
        document.onclick = event => {
          if (!event.isTrusted || event.target.id !== (round % 2 ? "a" : "b")) {
            log.textContent = "miss";
            return;
          }
          const latency = performance.now() - start;
          log.removeAttribute("data-round");
          fetch("/hit/" + latency).then(() => {
            if (++round === 20) log.textContent = "done";
            else requestAnimationFrame(activate);
          });
        };
        function activate() {
          start = performance.now();
          log.dataset.round = round;
        }
        setTimeout(activate, 250);
      }
    </script>`);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
after(async () => {
  server.close();
  await rm(dir, { recursive: true, force: true });
});
const base = "http://127.0.0.1:" + server.address().port;

async function run(t, policy, path = "/", ...args) {
  const file = join(dir, "policy.js");
  await writeFile(file, policy);
  const child = spawn(process.execPath, [cli, "run", base + path, file, "--headless", "--seconds", "20", ...args],
    { windowsHide: true, timeout: 60000 });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let errors = "";
  child.stderr.on("data", chunk => { errors += chunk; });
  const finished = once(child, "close");
  const start = await lines.next();
  assert.ok(start.value, errors || "missing start event");
  const { id, state } = JSON.parse(start.value);
  if (state !== "running") await finished;
  assert.equal(state, "running", errors);
  const control = cmd => spawnSync(process.execPath, [cli, cmd, id], { encoding: "utf8", timeout: 4000 });
  return { control, async finish() {
    const [code] = await finished;
    const end = await lines.next();
    assert.ok(end.value, errors);
    const result = JSON.parse(end.value);
    assert.equal(result.state, "stopped");
    assert.equal(result.id, id);
    return { ...result, code };
  } };
}

test("prioritize simultaneous targets, deduplicate and press a key", async t => {
  const live = await run(t, `() => {
    const log = document.querySelector("output").textContent;
    // Enter activates the focused button once more.
    if (log === "baEntera") return {done:true};
    return [{key:"first",click:"#a"}, {key:"second",click:"#b",priority:2},
      {key:"confirm",press:"Enter",priority:-1}];
  }`);
  const result = await live.finish();
  assert.equal(result.reason, "done");
  assert.equal(result.actions, 3);
  assert.equal(result.code, 0);
});

for (const screen of [false, true]) {
  test(screen ? "pixel input from a screenshot" : "pixel input from a 2D canvas", async t => {
    const live = await run(t, `image => {
      if(document.querySelector("output").textContent === "CANVAS") return {done:true};
      const canvas = document.querySelector("canvas");
      const red = image ? image.data[(80 * image.width + 150)*4+1] < 80 :
        canvas.getContext("2d").getImageData(150,30,1,1).data[0] > 200;
      if(red) return {key:"pixel", click:[150,80]};
    }`, "/", ...(screen ? ["--screen"] : []));
    const result = await live.finish();
    assert.equal(result.reason, "done");
    assert.equal(result.actions, 1);
  });
}

test("a page whose server takes 5 seconds to answer still opens", async t => {
  const live = await run(t, "() => ({done:true})", "/slow");
  assert.equal((await live.finish()).reason, "done");
});

test("halt interrupts an idle run and releases its control channel", async t => {
  const live = await run(t, "() => null");
  assert.equal(JSON.parse(live.control("status").stdout).actions, 0);
  assert.equal(live.control("halt").status, 0);
  assert.equal((await live.finish()).reason, "halt");
  assert.equal(live.control("status").status, 1);
});

for (const [path, reason] of [["/dialog", "dialog"], ["/reload", "navigation"], ["/popup", "popup"]]) {
  test("stop after " + reason + " without replaying input", async t => {
    const live = await run(t, '() => ({key:"round" + document.querySelector("output").textContent, click:"#a"})', path);
    const started = performance.now();
    const result = await live.finish();
    assert.equal(result.reason, reason);
    assert.equal(result.actions, 1);
    assert.ok(performance.now() - started < 3000, "should not wait for the CDP timeout");
  });
}

test("keep observing after a same-document route change", async t => {
  const live = await run(t, '() => location.pathname === "/step2" ? {done:true} : {key:"next",click:"#a"}', "/push");
  assert.equal((await live.finish()).reason, "done");
});

test("a changed decision is discarded before input", async t => {
  const live = await run(t, `() => {
    globalThis.turn = (globalThis.turn || 0) + 1;
    if (turn > 6) return {done:true};
    return {key: String(turn), click: "#a"};
  }`);
  const result = await live.finish();
  assert.equal(result.actions, 0);
  assert.ok(result.discarded > 0);
});

test("a stationary screen can be refreshed when a delayed action becomes ready", async t => {
  const live = await run(t, `image => {
    globalThis.start ??= performance.now();
    if (document.querySelector("output").textContent === "a") return {done:true};
    if (image && performance.now() - start > 600) return {key:"ready",click:"#a"};
  }`, "/", "--screen");
  assert.equal((await live.finish()).reason, "done");
});

test("a decision that changes at pointer delivery never reaches the button", async t => {
  const live = await run(t, `() => {
    if (document.querySelector("output").textContent) throw new Error();
    globalThis.calls = (globalThis.calls || 0) + 1;
    if (calls >= 3) return {done:true};
    return {key:"stale",click:"#a"};
  }`);
  const result = await live.finish();
  assert.equal(result.reason, "done");
  assert.equal(result.discarded, 1);
});

test("screen input remains possible during continuous animation", async t => {
  // Slower than the frames arrive. If old frames queued up, the one behind the
  // click would be stale after 60 calls.
  const live = await run(t, `image => {
    if (document.querySelector("output").textContent === "CANVAS") return {done:true};
    globalThis.calls = (globalThis.calls || 0) + 1;
    const end = performance.now() + 20;
    while (performance.now() < end);
    if (calls > 60 && image.data[4 * (image.width * 80 + 150)] > 200) return {key:"red",click:[150,80]};
  }`, "/animate", "--screen", "--seconds", "40");
  assert.equal((await live.finish()).reason, "done");
});

test("respond to 20 successive targets including repeats without a wrong click", async t => {
  const live = await run(t, `() => {
    const log = document.querySelector("output");
    if (log.textContent === "miss") throw new Error();
    if (log.textContent === "done") return { done:true };
    const n = log.dataset.round;
    if (n) return {key:n, click:n % 2 ? "#a" : "#b"};
  }`, "/series");
  const result = await live.finish();
  assert.equal(result.reason, "done");
  assert.equal(result.actions, 20);
  assert.equal(hits.length, 20);
  hits.sort((a,b) => a-b);
  t.diagnostic("target to trusted click (20 rounds) p50=" + hits[9].toFixed(1) + "ms p95=" + hits[18].toFixed(1) + "ms");
});

test("the action budget stops a policy that never finishes", async t => {
  const live = await run(t, '() => ({key:"one", click:"#a"})', "/", "--limit", "1");
  const result = await live.finish();
  assert.equal(result.reason, "limit");
  assert.equal(result.actions, 1);
  assert.equal(result.code, 1);
});

test("a page that freezes on a key ends the run before a slow page would", async t => {
  const live = await run(t, '() => ({key:"k",press:"a"})', "/freeze-key");
  const start = performance.now();
  assert.equal((await live.finish()).reason, "error");
  assert.ok(performance.now() - start < 10000, "should not wait the 12 seconds that opening allows");
});

test("timeout closes a frozen renderer without waiting for its response", async t => {
  const live = await run(t, "() => { for (;;) {} }", "/", "--seconds", "1");
  const start = performance.now();
  const result = await live.finish();
  assert.equal(result.reason, "timeout");
  assert.equal(result.actions, 0);
  // The pending call began with the run, so waiting for it would end at the
  // 4 second limit on a command.
  assert.ok(performance.now() - start < 3500);
});
