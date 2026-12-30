import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { promisify } from 'node:util';

function measure(...args) {
  return promisify(execFile)(process.execPath, ['measure.mjs', ...args], {
    cwd: import.meta.dirname, timeout: 30000,
  });
}

test('rejects remote and credentialed input without printing it', async () => {
  for (const url of ['https://example.org/?private', 'http://private@localhost/']) {
    await assert.rejects(measure(url), error => {
      assert.match(error.stderr, /loopback/);
      assert.doesNotMatch(error.stderr, /private/);
      return true;
    });
  }
});

test('one sweep finds inner differences with identical outer spacing and reports coverage', async t => {
  const server = createServer((req, res) => {
    if (req.url === '/missing') return res.writeHead(404).end();
    if (req.url === '/redirect') return res.writeHead(302, { location: '/' }).end();
    const changed = req.url.startsWith('/changed');
    const panel = req.url === '/other' ? 'aside' : 'section';
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><style>
      main {padding:30px}
      section, aside {display:flex; flex-direction:column; gap:${changed ? 3 : 8}px; padding:12px}
      section > div, aside > div {height:24px}
      @media(max-width:500px) {section > div {margin-left:${changed ? 4 : 0}px}}
    </style><main><${panel} id="panel"><div></div><div></div></${panel}>
    <section data-measure-ignore id="ignored"><div></div></section>
    <button id="tiny" style="width:12px;height:12px;padding:0"></button></main>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const url = suffix => origin + suffix;
  const { stdout } = await measure('--width', '400', url('/'), url('/changed?private'));
  assert.match(stdout, /2\/2 screens measured, differing groups to review = 1/);
  assert.match(stdout, /1\s+#panel\s+12 12 12 12\s+-\s+8/);
  assert.match(stdout, /2\s+#panel\s+12 12 12 16\s+-\s+3/);
  assert.match(stdout, /target-size.*#tiny/);
  assert.doesNotMatch(stdout, /private|ignored/);
  const selected = await measure('--peers', 'section, aside', url('/#one'), url('/other'));
  assert.equal(selected.stdout.match(/#panel/g)?.length, 2);
  assert.doesNotMatch(selected.stdout, /ignored/);
  await assert.rejects(measure(url('/missing'), url('/redirect'), url('/'), url('/same')), error => {
    assert.match(error.stderr, /1.*404/);
    assert.match(error.stderr, /2.*redirect/i);
    assert.match(error.stdout, /3.*target-size/);
    assert.match(error.stdout, /2\/4 screens measured, differing groups to review = 0/);
    assert.doesNotMatch(error.stdout, /#panel/);
    return true;
  });
});

test('waits through loading and layout changes, and never counts a stalled route', async t => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    const stuck = req.url === '/stuck';
    res.end(`<!doctype html>
      <style>.row {display:flex;gap:4px}button {height:32px}</style>
      <nav>Menu</nav><main><div role="progressbar"><div style="width:25%">25%</div></div></main>
      <script>
        if (!${stuck}) setTimeout(() => {
          document.querySelector('main').innerHTML =
            '<div class="row"><button>Open</button><button>Edit</button></div>' +
            '<svg><path d="M0 0h10v10z"/></svg>';
          setTimeout(() => document.querySelector('.row').style.gap = '16px', 200);
        }, 1300);
      </script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  await assert.rejects(measure('--all', origin, origin + '/stuck'), error => {
    assert.match(error.stderr, /2 unmeasured: .*ready/);
    assert.match(error.stdout, /1\/2 screens measured/);
    assert.match(error.stdout, /\.row.*Open.*\s16\s+-/);
    assert.doesNotMatch(error.stdout, /progressbar|25%|nth-of-type|path/);
    return true;
  });
});

test('summarizes repeated controls and prioritizes clipped text over cosmetic differences', async t => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><style>
      body {overflow-x:auto} main {width:110vw}
      button {height:16px} .tick {position:absolute;left:-9px;top:100px}
      .card {display:grid;gap:8px;padding:6px} .card:last-child {gap:2px}
    </style><main><div class="tick">January</div>
    <progress value=".6"></progress>
    ${Array.from({length:30}, (_,i) => `<section class="card">
    <button><svg width="12" height="12"><rect width="8" height="8"/></svg>Item ${i}</button>
    <div>Details</div></section>`).join('')}</main>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { stdout } = await measure('--ready', '.card', 'http://127.0.0.1:' + server.address().port);
  assert.match(stdout, /viewport.*\.tick.*January.*9/);
  assert.match(stdout, /\.card.*Item 29/);
  assert.doesNotMatch(stdout, /progress|rect|nth-of-type/);
  assert.ok(stdout.split('\n').length <= 24, stdout);
});

test('accepts rewritten queries, reports changed paths and groups generated IDs across screens', async t => {
  const server = createServer((req, res) => {
    const target = req.url === '/protected' ? '/signin?private' : '?normalized=1';
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><script>history.replaceState({}, '', '${target}')</script>
    <style>button {height:18px;padding:0;border:0;line-height:12px}</style>
    ${Array.from({length:7}, (_,i) =>
      `<button class="tool" id="react-aria240-_r_${i}_">Edit ${i}</button>`).join('')}
    <button class="menu" id=":r9:">Menu</button>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  await assert.rejects(measure(origin + '/?view=a', origin + '/?view=b', origin + '/protected'), error => {
    assert.match(error.stderr, /3 unmeasured: redirect.*\/signin/);
    assert.doesNotMatch(error.stderr, /private/);
    assert.match(error.stdout, /2\/3 screens measured/);
    assert.match(error.stdout, /1,2 target-size button\.tool .*Edit 0.*×14/);
    assert.match(error.stdout, /1,2 target-size button\.menu .*Menu.*×2/);
    assert.match(error.stdout, /16 DOM alerts in 2 groups/);
    assert.equal(error.stdout.match(/target-size/g)?.length, 2);
    assert.doesNotMatch(error.stdout, /react-aria|:r9:/);
    return true;
  });
});

test('waits for data and finite animations, notices hash routes and survives shadowed form properties', async t => {
  const pages = {
    '/late': `<nav>Menu</nav><main id="app"><p>Loading...</p></main><script>
      new EventSource('/events');
      fetch('/data').then(response => response.text()).then(html => { app.innerHTML = html; });
    </script>`,
    '/enter': `<style>@keyframes up {from {transform:translateY(40px)}}
      li {height:20px;margin:0;list-style:none;animation:up 1.2s both}
      li:nth-child(2) {animation-delay:.3s} li:nth-child(3) {animation-delay:.6s}</style>
      <main><ul class="cards" style="display:grid;gap:8px;margin:0;padding:0">
      <li>One</li><li>Two</li><li>Three</li></ul></main>`,
    '/form': `<form class="editor" style="display:grid;gap:6px"><input type="hidden" name="id">
      <input name="title"><input name="children"></form>`,
    '/hash': `<main>Sign in</main><script>location.hash = '#/signin#token=private'</script>`,
    '/restless': `<style>@keyframes zoom {to {transform:scale(1.1)}}</style>
      <main><div class="tiles" style="display:grid;gap:8px;animation:zoom 60s"><p>A</p><p>B</p></div><i id="slide"></i></main>
      <script>fetch('/open'); location.hash = '#/home#token=private';
      setInterval(() => { slide.style.cssText = 'display:block;height:' + (Date.now() % 97) + 'px'; }, 1300)</script>`,
    '/leaves': `<main>Orders</main><script>setTimeout(() => { location.href = '/signin?private'; }, 200)</script>`,
  };
  const server = createServer((req, res) => {
    if (req.url === '/events') return res.writeHead(200, { 'Content-Type': 'text/event-stream' }).write(':\n\n');
    res.setHeader('Content-Type', 'text/html');
    if (req.url === '/open') return;
    if (req.url === '/data') {
      return setTimeout(() => res.end('<div class="list" style="display:grid;gap:8px"><p>A</p><p>B</p></div>'), 1500);
    }
    res.end('<!doctype html>' + pages[req.url]);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  await assert.rejects(measure('--all', ...['/late', '/enter', '/form', '/hash#/orders', '/leaves', '/restless'].map(path => origin + path)), error => {
    assert.match(error.stderr, /4 unmeasured: redirect to another hash route/);
    assert.match(error.stderr, /5 unmeasured: redirect to \/signin/);
    assert.doesNotMatch(error.stderr + error.stdout, /private|Loading|\[object/);
    assert.match(error.stdout, /4\/6 screens measured/);
    assert.match(error.stdout, /Screen 6: a request was still open, it was still moving, it opened another hash route\./);
    assert.equal(error.stdout.match(/^Screen \d/gm).length, 1);
    assert.match(error.stdout, /6\tdiv\.tiles/);
    assert.match(error.stdout, /1\tdiv\.list/);
    assert.match(error.stdout, /2\tul\.cards.*\t0 0 0 0\t-\t8/);
    assert.match(error.stdout, /3\tform\.editor/);
    return true;
  });
});
