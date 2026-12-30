import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { vendor } from '../../browser/scripts/devtools.js';
import { executableFor } from '../../browser/scripts/selection.js';
import { liveTarget } from './board-live.mjs';

const usage = 'node measure.mjs [--width 1280] [--ready ".loaded"] [--all] [--peers ".card, article"] http://localhost:3000/ ...';
const source = readFileSync(new URL('./measure-dom.js', import.meta.url), 'utf8');
class Unmeasured extends Error {}

async function openBrowser() {
  const entry = join(vendor, 'chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/third_party/index.js');
  if (!existsSync(entry)) throw new Error('Run vendor.sh sync chrome-devtools-mcp or vendor.ps1 sync chrome-devtools-mcp.');
  const executablePath = executableFor(process.platform, process.env);
  if (!executablePath) throw new Error('Set BROWSER_EXECUTABLE to an installed Chromium browser.');
  const { loadBrowser } = await import(pathToFileURL(entry).href);
  const { puppeteer } = await loadBrowser();
  return puppeteer.launch({
    executablePath, headless: true, pipe: true, timeout: 15000, protocolTimeout: 15000,
    args: ['--disable-component-update', '--skip-origin-startup-dialog'],
  });
}

// A quiet network can still leave a spinner on screen while the app computes.
async function settled({ ready, peers, limit }) {
  const visible = node => node.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    && node.getClientRects().length;
  const shown = selector => [...document.querySelectorAll(selector)].some(visible);
  const loading = '[aria-busy="true"], progress, [role="progressbar"], .loading, .loader, .progress, .progress-bar, .spinner, .skeleton';
  const start = performance.now();
  let last, since, state;
  while (performance.now() - start < limit) {
    const main = [...document.querySelectorAll('main, [role="main"]')].find(visible) || document.body;
    const content = ready ? shown(ready) : !shown(loading) && main &&
      (main.innerText.trim() || [...main.querySelectorAll('button, input, img, canvas, iframe')].some(visible));
    // Offsets ignore transforms, so an entry animation looks still. Endless ones never finish.
    const moving = !ready && document.getAnimations().some(animation => animation.playState === 'running'
      && Number.isFinite(animation.effect?.getComputedTiming().endTime));
    if (content && (!peers || shown(peers)) && document.fonts.status === 'loaded') {
      const layout = [...document.body.querySelectorAll('*')]
        .filter(node => node instanceof HTMLElement && visible(node))
        .map(node => [node.offsetLeft, node.offsetTop, node.offsetWidth, node.offsetHeight]).join('|');
      if (layout !== last) since = performance.now();
      else if (performance.now() - since >= 400) {
        if (!moving) return 'still';
        state = 'moving';
      }
      last = layout;
    } else {
      last = undefined;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return state;
}

async function inspect(page, url, { width, ready, peers }) {
  await page.setViewport({ width, height: 800 });
  // A sign-in redirect could measure the same screen in place of every requested route.
  await page.setRequestInterception(true);
  const requested = new URL(url);
  // A hash router keeps its route behind "#/". Other hashes only point into the screen.
  // Sign-in flows return tokens there, so compare a route but never print it.
  const route = ({ hash }) => /^#!?\/./.test(hash) ? hash.split('?')[0] : '';
  function redirectPath(address) {
    const current = new URL(address);
    if (current.origin !== requested.origin || current.pathname !== requested.pathname) {
      return ['http:', 'https:'].includes(current.protocol) ? current.pathname : current.protocol;
    }
    return route(requested) && route(current) !== route(requested) ? 'another hash route' : null;
  }
  let redirected, answered = 0;
  const pending = new Set();
  const done = request => { if (pending.delete(request)) answered = Date.now(); };
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      redirected ||= redirectPath(request.url());
      if (redirected) return request.abort();
    }
    // An event stream stays open for as long as the page does.
    if (request.resourceType() !== 'eventsource') pending.add(request);
    return request.continue();
  });
  const response = await page.goto(url, { waitUntil: 'load', timeout: 15000 }).catch(() => null);
  if (redirected) throw new Unmeasured('redirect to ' + redirected);
  if (!response?.ok()) throw new Unmeasured(response ? 'HTTP ' + response.status() : 'navigation failed');
  // Single-page apps can normalize their query or hash without leaving the route.
  // Content that waits for data looks as still as finished content, unless a selector names the latter.
  const quiet = () => ready || !pending.size && Date.now() - answered >= 400;
  const deadline = Date.now() + 8000;
  let state, settledOnce;
  do {
    state = await page.evaluate(settled, { ready, peers, limit: Math.max(1000, deadline - Date.now()) }).catch(error => {
      if (!redirected) throw error;
    });
    settledOnce ||= state;
  } while (state === 'still' && !quiet() && Date.now() < deadline);
  const destination = redirected || redirectPath(page.url());
  if (destination) throw new Unmeasured('redirect to ' + destination);
  if (!settledOnce) {
    throw new Unmeasured('content not ready or unstable after 8s. Check --ready and --peers.');
  }
  const report = await page.evaluate(source);
  if (peers) report.boxes = await page.evaluate(peers => window.measureDOM({ peers }).boxes, peers);
  if (!report.boxes.length) throw new Unmeasured('no measurable content');
  // Streams, polling and slow effects can outlast the wait on a finished screen, so say it and measure.
  report.notes = [
    !quiet() && 'a request was still open',
    state !== 'still' && 'it was still moving',
    !route(requested) && route(new URL(page.url())) && 'it opened another hash route',
  ].filter(Boolean);
  return report;
}

function print(reports, { peers, all }, total) {
  const groups = new Map(), alerts = [];
  for (const [screen, { findings, boxes }] of reports) {
    for (const item of findings) alerts.push({ screen, ...item });
    for (const { group, element, inset, x, y } of boxes) {
      if (!groups.has(group)) groups.set(group, new Map());
      const variants = groups.get(group);
      const gaps = [x.join(',') || '-', y.join(',') || '-'].join('\t');
      const values = inset.join(' ') + '\t' + gaps;
      if (!variants.has(values)) variants.set(values, { gaps, rows: [] });
      variants.get(values).rows.push([screen, element]);
    }
  }
  const differing = [...groups].filter(([, variants]) => variants.size > 1);
  console.log(`Spacing: ${reports.size}/${total} screens measured, differing groups to review = ${differing.length}`);
  for (const [screen, { notes }] of reports) {
    if (notes.length) console.log(`Screen ${screen}: ${notes.join(', ')}. If this is not the loaded screen, name it with --ready.`);
  }
  const priority = ['viewport', 'clipped-text', 'alignment', 'wrap', 'target-size', 'overflow'];
  alerts.sort((a, b) => priority.indexOf(a.kind) - priority.indexOf(b.kind));
  const causes = new Map();
  for (const alert of alerts) {
    const key = JSON.stringify([alert.kind, alert.elementKind]);
    if (!causes.has(key)) causes.set(key, []);
    causes.get(key).push(alert);
  }
  const alertRows = all ? alerts.map(alert => [alert]) : [...causes.values()].slice(0, 5);
  for (const matches of alertRows) {
    const { kind, element, screen, elementKind, ...details } = matches[0];
    const screens = [...new Set(matches.map(item => item.screen))].join(',');
    const count = matches.length > 1 ? ' ×' + matches.length : '';
    console.log(screens, kind, stripVTControlCharacters(element), JSON.stringify(details) + count);
  }
  // A changed gap is less sensitive to text length and unused room than a changed inset.
  const variedGaps = variants => new Set([...variants.values()].map(v => v.gaps)).size > 1;
  const compact = !peers && !all;
  const entries = compact ? differing.sort((a, b) => variedGaps(b[1]) - variedGaps(a[1])).slice(0, 4) : [...groups];
  if (entries.length) console.log('Screen\tElement\tInset T R B L (CSS px)\tX gaps\tY gaps');
  let printed = 0;
  for (const [group, variants] of entries) {
    console.log(stripVTControlCharacters(group), `(${variants.size} variants)`);
    const byCount = [...variants].sort((a, b) => b[1].rows.length - a[1].rows.length);
    const choices = compact && byCount.length > 1 ? [byCount[0], byCount.at(-1)] : byCount;
    for (const [values, { rows }] of choices) {
      for (const [screen, element] of compact ? rows.slice(0, 1) : rows) {
        const count = compact && rows.length > 1 ? ' ×' + rows.length : '';
        console.log([screen, stripVTControlCharacters(element), values + count].join('\t'));
        printed++;
      }
    }
  }
  if (!all) {
    console.log(`Summary: ${alerts.length} DOM alerts in ${causes.size} groups, ${printed} spacing rows shown. Use --all for every row.`);
  }
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    ready: { type: 'string' }, all: { type: 'boolean' },
    width: { type: 'string', default: '1280' }, peers: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) return console.log(usage);
  const width = Number(values.width);
  if (!Number.isInteger(width) || width < 1 || width > 16384 || !positionals.length || values.peers === '' || values.ready === '') throw new Error(usage);
  const urls = positionals.map(input => {
    try {
      const url = liveTarget(input);
      if (!url.username && !url.password) return url.href;
    } catch { /* Do not echo private URLs. */ }
    throw new Error('Use HTTP loopback URLs without login details.');
  });
  const reports = new Map();
  const browser = await openBrowser();
  try {
    for (const [index, url] of urls.entries()) {
      // Isolate service workers and storage across routes.
      const context = await browser.createBrowserContext();
      try {
        reports.set(index + 1, await inspect(await context.newPage(), url, { ...values, width }));
      } catch (error) {
        const reason = error instanceof Unmeasured ? error.message : 'check the page and selector';
        console.error(`Screen ${index + 1} unmeasured: ${reason}`);
        process.exitCode = 1;
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  print(reports, values, urls.length);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
