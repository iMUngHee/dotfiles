import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { constants, existsSync } from "node:fs";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { vendor } from "../browser/scripts/devtools.js";
import { executableFor } from "../browser/scripts/selection.js";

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
  const executablePath = executableFor(process.platform, process.env);
  if (!existsSync(executablePath)) throw new Error("Install Chromium or set BROWSER_EXECUTABLE to its executable.");
  return puppeteer.launch({ executablePath, headless: true, pipe: true, timeout: 15000, protocolTimeout: 15000 });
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

async function render([source, output = "", at, extra]) {
  const still = output.endsWith(".png");
  const time = Number(at ?? 0);
  if (!source || extra !== undefined || (still
    ? at?.trim() === "" || !Number.isFinite(time) || time < 0
    : !output.endsWith(".mp4") || at !== undefined)) {
    throw new Error("Usage: node render.mjs scene.html clip.mp4 | node render.mjs scene.html frame.png [seconds]");
  }
  if (existsSync(output)) throw new Error(`Already exists: ${output}`);
  const html = await readFile(source, "utf8");
  if (!still) {
    const encoders = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8" });
    if (encoders.status !== 0 || !/\blibx264\b/.test(encoders.stdout)) {
      throw new Error("Install FFmpeg with libx264 and put ffmpeg on PATH.");
    }
  }

  const browser = await openBrowser();
  try {
    const page = await browser.newPage();
    await page.setOfflineMode(true);
    await page.goto("about:blank#render");
    await page.setContent(html, { timeout: 10000 });
    const { size, duration, ready } = await page.evaluate(() => ({
      size: window.size ?? [1920, 1080], duration: window.duration, ready: typeof window.seek === "function",
    }));
    if (!ready || !Number.isFinite(duration) || duration <= 0 || !Array.isArray(size) ||
        size.length !== 2 || size.some(n => !Number.isInteger(n) || n < 2 || n % 2)) {
      throw new Error("Expected window.seek(seconds), positive window.duration and even pixel dimensions in window.size.");
    }
    if (time > duration) throw new Error("Time exceeds scene duration.");
    await page.setViewport({ width: size[0], height: size[1], deviceScaleFactor: 1 });

    async function shot(seconds) {
      await page.evaluate(async t => {
        await window.seek(t);
        document.body.getBoundingClientRect();
        await document.fonts.ready;
      }, seconds);
      return page.screenshot({ type: "png", optimizeForSpeed: true });
    }

    if (still) {
      await writeFile(output, await shot(time), { flag: "wx" });
      return;
    }
    async function* frames() {
      const count = Math.ceil(duration * fps);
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
