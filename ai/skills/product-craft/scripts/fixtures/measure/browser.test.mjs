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
test('fields named like form properties or methods do not stop the measurement', { timeout: 30000 }, async () => {
  await navigate(pathToFileURL(join(directory, 'clean.html')).href);
  await evaluate(`document.body.insertAdjacentHTML('beforeend',
    '<form data-measure-row style="display:flex;align-items:flex-start">' +
    '<input name="checkVisibility" type="hidden">' +
    '<input name="id" style="height:40px"><input name="children" style="height:60px"></form>')`);
  const report = await evaluate(measureSource);
  assert.deepEqual(report.findings.map(item => item.kind), ['alignment']);
  assert.match(report.findings[0].element, /form:nth-of-type/);
});
test('Tab finds a collapsed pane and measures its replacement after focus moves', async () => {
  await navigate(pathToFileURL(join(directory, 'clean.html')).href);
  await evaluate(`document.body.insertAdjacentHTML('afterbegin',
    '<div id="pane" tabindex="0" style="width:160px;height:0;overflow:hidden">Source</div>')`);
  const tab = async () => {
    for (const type of ['keyDown', 'keyUp']) {
      await call('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    }
  };
  const initial = await evaluate(measureSource);
  assert.deepEqual(initial.findings, []);
  await tab();
  assert.equal(await evaluate('document.activeElement.id'), 'pane');
  const collapsed = await evaluate('measureDOM()');
  assert.deepEqual(collapsed.findings.map(f => [f.kind, f.element]), [['focus-unseen', '#pane']]);
  assert.deepEqual(collapsed.focus, { element: '#pane', width: 160, height: 0, exposed: false });
  await tab();
  const next = await evaluate('measureDOM()');
  assert.equal(next.focus.exposed, true);
  assert.equal(next.focus.height, 48);
  assert.deepEqual(next.findings, []);
});

test('focus exposure accounts for clipping, covering, descendants and measurement scope', async () => {
  await navigate(pathToFileURL(join(directory, 'clean.html')).href);
  await evaluate(`document.body.insertAdjacentHTML('beforeend',
    '<div id="clip" style="width:100px;overflow:hidden"><div id="item" tabindex="0" style="width:100px;height:40px">' +
    '<span style="display:block;height:100%">Item</span></div></div>'); document.querySelector('#item').focus()`);
  await evaluate(measureSource);
  const focus = style => evaluate(`document.querySelector('#clip').style.cssText = ${JSON.stringify(style)}; measureDOM().focus`);
  assert.equal((await focus('width:24px;overflow:hidden')).exposed, true);
  assert.equal((await focus('height:0;overflow:hidden')).exposed, false);
  assert.equal((await focus('opacity:0')).exposed, false);
  assert.equal((await focus('position:fixed;top:-100px')).exposed, false);
  assert.equal((await focus('pointer-events:none')).exposed, null);
  await focus('');
  await evaluate(`document.body.insertAdjacentHTML('beforeend',
    '<div style="position:fixed;inset:0;background:white"></div>')`);
  assert.equal(await evaluate('measureDOM().focus.exposed'), false);
  assert.equal(await evaluate('measureDOM({root: document.querySelector(".row")}).focus'), null);
  await evaluate(`document.querySelector('#clip').setAttribute('data-measure-ignore', '')`);
  assert.equal(await evaluate('measureDOM().focus'), null);
});

test('a clipped tool label is reported only after expansion', async t => {
  const resize = width => call('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
  t.after(() => resize(1280));
  await resize(1100);
  await navigate(pathToFileURL(join(directory, 'clean.html')).href);
  await evaluate(`document.body.insertAdjacentHTML('afterbegin',
    '<details><summary>Expand tools</summary>' +
    '<div id="tools" style="width:40px;overflow:hidden;white-space:nowrap">Fit to screen</div></details>')`);
  const initial = await evaluate(measureSource);
  assert.deepEqual(initial.findings, []);
  const expanded = await evaluate('document.querySelector("summary").click(); measureDOM()');
  assert.ok(expanded.findings.some(f => f.kind === 'clipped-text' && f.element === '#tools'));
});
