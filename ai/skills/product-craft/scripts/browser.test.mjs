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
