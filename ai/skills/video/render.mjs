import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { constants, existsSync } from "node:fs";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { vendor } from "../browser/scripts/devtools.js";
import { renderBrowser } from "./browser.mjs";

const fps = 30;

async function openBrowser() {
  const entry = join(vendor, "chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/third_party/index.js");
  if (!existsSync(entry)) {
    const sync = process.platform === "win32"
      ? 'pwsh -File "$HOME/.config/windows/scripts/vendor.ps1"'
      : 'bash "$HOME/.config/ai/scripts/vendor.sh"';
    throw new Error(`Install the browser driver with ${sync} sync chrome-devtools-mcp`);
  }
  const { loadBrowser } = await import(pathToFileURL(entry).href);
  const { puppeteer } = await loadBrowser();
  const executablePath = renderBrowser();
  if (!executablePath || !existsSync(executablePath)) throw new Error("Install Chromium or set BROWSER_EXECUTABLE to its executable.");
  const browser = await puppeteer.launch({
    executablePath, headless: true, pipe: true, timeout: 15000, protocolTimeout: 15000,
    // Page settings do not reach the browser's own component downloads.
    args: ["--disable-component-update"],
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
  });
  // The export then fails like any other and removes its files.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => browser.close());
  return browser;
}

async function encode(output, frames) {
  // Publish only a finished MP4. Even a late encoder failure can leave a file.
  const dir = await mkdtemp(join(tmpdir(), "video-"));
  try {
    const file = join(dir, "clip.mp4");
    const ff = spawn("ffmpeg", ["-v", "error", "-f", "image2pipe", "-framerate", String(fps), "-i", "-",
      "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file],
      { stdio: ["pipe", "ignore", "inherit"] });
    const closed = once(ff, "close");
    try {
      const [[status]] = await Promise.all([closed, pipeline(frames, ff.stdin)]);
      if (status !== 0) throw new Error(`FFmpeg exited with status ${status}`);
      await copyFile(file, output, constants.COPYFILE_EXCL);
    } finally {
      if (ff.exitCode === null) ff.kill();
      await closed;
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function savePng(output, png, next) {
  for (let n = 1; ; n++) {
    const file = n === 1 ? output : output.slice(0, -4) + "-" + n + ".png";
    try {
      await writeFile(file, png, { flag: "wx" });
      if (next) console.log(file);
      return;
    } catch (error) {
      if (!next || error.code !== "EEXIST") throw error;
    }
  }
}

async function render([source, output = "", ...args]) {
  const still = output.endsWith(".png");
  const next = still && args.includes("--next");
  const deviceScaleFactor = still && args.includes("--2x") ? 2 : 1;
  const [at, extra] = still ? args.filter(arg => arg !== "--next" && arg !== "--2x") : args;
  const time = Number(at ?? 0);
  if (!source || extra !== undefined || (still
    ? at?.trim() === "" || !Number.isFinite(time) || time < 0
    : !output.endsWith(".mp4") || at !== undefined)) {
    throw new Error("Usage: node render.mjs scene.html clip.mp4 | node render.mjs scene.html frame.png [seconds] [--2x] [--next]");
  }
  if (!next && existsSync(output)) throw new Error(`Already exists: ${output}`);
  if (!existsSync(dirname(resolve(output)))) throw new Error(`No such folder: ${dirname(output)}`);
  if (!existsSync(source)) throw new Error(`No such file: ${source}`);
  if (!still) {
    const encoders = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8" });
    if (encoders.status !== 0 || !/\blibx264\b/.test(encoders.stdout)) {
      throw new Error("Install FFmpeg with libx264 and put ffmpeg on PATH.");
    }
  }

  const browser = await openBrowser();
  try {
    const page = await browser.newPage();
    // A scene draws on through a missing file or a failed script.
    let fault;
    page.on("pageerror", error => { fault ??= error; });
    page.on("requestfailed", request => {
      const reason = request.failure()?.errorText;
      if (reason !== "net::ERR_ABORTED") fault ??= new Error(`${reason}: ${request.url()}`);
    });
    await page.setOfflineMode(true);
    await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor });
    await page.goto(`${pathToFileURL(source)}#render`, { timeout: 10000 });
    const { size, duration, ready } = await page.evaluate(() => ({
      size: window.size ?? [1920, 1080], duration: window.duration, ready: typeof window.seek === "function",
    }));
    if (fault) throw fault;
    if (!ready || !Number.isFinite(duration) || duration <= 0 || !Array.isArray(size) ||
        size.length !== 2 || size.some(n => !Number.isInteger(n) || n < 2 || n % 2)) {
      throw new Error("Expected window.seek(seconds), positive window.duration and even pixel dimensions in window.size.");
    }
    if (time > duration) throw new Error("Time exceeds scene duration.");
    if (size[0] !== 1920 || size[1] !== 1080) {
      // Scenes may measure the window once, while loading.
      await page.setViewport({ width: size[0], height: size[1], deviceScaleFactor });
      await page.reload({ timeout: 10000 });
    }

    async function shot(seconds) {
      await page.evaluate(async t => {
        await window.seek(t);
        document.body.getBoundingClientRect();
        await document.fonts.ready;
      }, seconds);
      const image = await page.screenshot({ type: "png", optimizeForSpeed: true });
      if (fault) throw fault;
      return image;
    }

    if (still) {
      await savePng(output, await shot(time), next);
      return;
    }
    async function* frames() {
      // 8.3 * 30 is a little over 249.
      const count = Math.ceil(duration * fps - 1e-6);
      for (let i = 0; i < count; i++) yield await shot(i / fps);
    }
    await encode(output, frames());
  } finally {
    await browser.close();
  }
}

render(process.argv.slice(2)).catch(error => {
  console.error("video:", error.message.split("\n")[0]);
  process.exitCode = 1;
});
