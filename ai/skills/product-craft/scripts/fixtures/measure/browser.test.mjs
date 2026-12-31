import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';
import { executableFor } from '../../../../browser/scripts/selection.js';

// Uses an installed Chromium browser; no browser or package is downloaded.
const browser = executableFor(process.platform, process.env);
let child, profile, socket, sessionId;
let sequence = 0;
const pending = new Map();
function call(method, params = {}, session = sessionId) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 10000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }));
  });
}
async function evaluate(expression) {
  const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function navigate(url) {
  await call('Page.navigate', { url });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await evaluate(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`)) return;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw new Error(`Navigation did not finish: ${url}`);
}
before(async () => {
  assert.ok(browser, 'No Chromium browser found. Set BROWSER_EXECUTABLE.');
  profile = await mkdtemp(join(tmpdir(), 'craft-geometry-'));
  child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  // The browser writes its endpoint here; its stderr is not reliably connected under every runner.
  let endpoint;
  for (let attempt = 0; attempt < 150 && !endpoint; attempt++) {
    try {
      const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/);
      if (port && path) endpoint = `ws://127.0.0.1:${port}${path}`;
    } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  assert.ok(endpoint, 'Browser did not expose CDP');
  socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const request = pending.get(message.id);
    if (!request) return;
    clearTimeout(request.timer);
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  };
  const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
  ({ sessionId } = await call('Target.attachToTarget', { targetId, flatten: true }));
  await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
}, { timeout: 30000 });
after(async () => {
  if (socket?.readyState === WebSocket.OPEN) {
    await call('Browser.close', {}, null);
    socket.close();
  }
  if (child?.exitCode === null) await new Promise(resolve => { child.once('exit', resolve); setTimeout(resolve, 2000); });
  // A browser that ignored the close request would keep the test process alive through its pipes.
  if (child?.exitCode === null) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    else child.kill('SIGKILL');
  }
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
});
const directory = fileURLToPath(new URL('.', import.meta.url));
const measureSource = await readFile(new URL('../../measure-dom.js', import.meta.url), 'utf8');
test('planted 3px offset, wrapped label, overflow and clipped text are measured', { timeout: 30000 }, async () => {
  await navigate(pathToFileURL(join(directory, 'defects.html')).href);
  const report = await evaluate(measureSource);
  assert.ok(report.findings.some(item => item.kind === 'alignment' && item.delta === 3), JSON.stringify(report));
  for (const kind of ['wrap', 'overflow', 'clipped-text']) {
    assert.ok(report.findings.some(item => item.kind === kind), `${kind}: ${JSON.stringify(report)}`);
  }
  console.log('planted findings:', JSON.stringify(report.findings));
});
test('clean layout, multiline prose and deliberate scrolling are not findings', { timeout: 30000 }, async () => {
  await navigate(pathToFileURL(join(directory, 'clean.html')).href);
  const report = await evaluate(measureSource);
  assert.deepEqual(report.findings, []);
  console.log('clean findings:', JSON.stringify(report.findings));
});
test('intent overrides, hidden subtrees and associated labels avoid false positives', { timeout: 30000 }, async () => {
  await navigate(pathToFileURL(join(directory, 'clean.html')).href);
  await evaluate(`document.body.insertAdjacentHTML('beforeend',
    '<label data-measure-wrap="allow" style="width:100px">An allowed multi line label</label>' +
    '<div data-measure-ignore><button style="height:10px;width:10px;padding:0">x</button></div>' +
    '<input id="check" type="checkbox"><label for="check">A generous clickable label</label>' +
    '<button id="tiny" style="width:12px;height:12px;padding:0;font-size:8px;line-height:1">x</button>')`);
  const report = await evaluate(measureSource);
  assert.deepEqual(report.findings.map(item => [item.kind, item.element]), [['target-size', '#tiny']]);
  assert.deepEqual(await evaluate('measureDOM({minTargetSize:0}).findings'), []);
});
test('fields named like form properties do not stop the measurement', { timeout: 30000 }, async () => {
  await navigate(pathToFileURL(join(directory, 'clean.html')).href);
  await evaluate(`document.body.insertAdjacentHTML('beforeend',
    '<form data-measure-row style="display:flex;align-items:flex-start">' +
    '<input name="id" style="height:40px"><input name="children" style="height:60px"></form>')`);
  const report = await evaluate(measureSource);
  assert.deepEqual(report.findings.map(item => item.kind), ['alignment']);
  assert.match(report.findings[0].element, /form:nth-of-type/);
});
