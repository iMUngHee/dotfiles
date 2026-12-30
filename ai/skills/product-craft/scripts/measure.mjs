import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { vendor } from '../../browser/scripts/devtools.js';
import { executableFor } from '../../browser/scripts/selection.js';
import { liveTarget } from './board-live.mjs';

const usage = 'node measure.mjs [--width 1280] [--peers ".card, article"] http://localhost:3000/ ...';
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

async function inspect(page, url, width, peers) {
  await page.setViewport({ width, height: 800 });
  // A sign-in redirect could measure the same screen in place of every requested route.
  await page.setRequestInterception(true);
  let redirected = false;
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()
        && (request.redirectChain().length || request.url().split('#')[0] !== url.split('#')[0])) {
      redirected = true;
      return request.abort();
    }
    return request.continue();
  });
  const response = await page.goto(url, { waitUntil: 'load', timeout: 15000 }).catch(() => null);
  if (redirected) throw new Unmeasured('redirect');
  if (!response?.ok()) throw new Unmeasured(response ? 'HTTP ' + response.status() : 'navigation failed');
  await page.waitForNetworkIdle({ idleTime: 200, timeout: 5000 });
  if (peers) await page.waitForSelector(peers, { visible: true, timeout: 3000 });
  await page.evaluate(async () => { await document.fonts.ready; });
  const report = await page.evaluate(source);
  if (peers) report.boxes = await page.evaluate(peers => window.measureDOM({ peers }).boxes, peers);
  if (redirected || page.url() !== url) throw new Unmeasured('redirect');
  if (!report.boxes.length) throw new Unmeasured('no measurable content');
  return report;
}

function print(reports, peers, total) {
  const groups = new Map();
  for (const [screen, { findings, boxes }] of reports) {
    console.log(`Screen ${screen}: ${boxes.length} boxes, ${findings.length} DOM alerts`);
    for (const item of findings) console.log(screen, JSON.stringify(item));
    for (const { group, element, inset, x, y } of boxes) {
      if (!groups.has(group)) groups.set(group, new Map());
      const variants = groups.get(group);
      const values = [inset.join(' '), x.join(',') || '-', y.join(',') || '-'].join('\t');
      if (!variants.has(values)) variants.set(values, []);
      variants.get(values).push([screen, element]);
    }
  }
  const differences = [...groups.values()].filter(variants => variants.size > 1).length;
  console.log(`Spacing: ${reports.size}/${total} screens measured, differing groups to review = ${differences}`);
  if (!peers && !differences) return;
  console.log('Screen\tElement\tInset T R B L (CSS px)\tX gaps\tY gaps');
  for (const [group, variants] of groups) {
    if (!peers && variants.size === 1) continue;
    console.log(stripVTControlCharacters(group), `(${variants.size} variants)`);
    for (const [values, matches] of variants) {
      for (const [screen, element] of matches) console.log([screen, stripVTControlCharacters(element), values].join('\t'));
    }
  }
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    width: { type: 'string', default: '1280' }, peers: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) return console.log(usage);
  const width = Number(values.width);
  if (!Number.isInteger(width) || width < 1 || width > 16384 || !positionals.length || values.peers === '') throw new Error(usage);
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
      const page = await browser.newPage();
      try {
        reports.set(index + 1, await inspect(page, url, width, values.peers));
      } catch (error) {
        const reason = error instanceof Unmeasured ? error.message : 'check the page and selector';
        console.error(`Screen ${index + 1} unmeasured: ${reason}`);
        process.exitCode = 1;
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
  print(reports, values.peers, urls.length);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
