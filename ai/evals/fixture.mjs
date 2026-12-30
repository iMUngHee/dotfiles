import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const cases = join(import.meta.dirname, "cases");
export const names = readdirSync(cases, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();

export function fixture(name, repo) {
  const source = join(cases, name);
  mkdirSync(repo);
  const scripts = { test: "node --test" };
  if (name === "wake") Object.assign(scripts, { start: "node bin/app.js", bench: "node bench/start.js" });
  writeFileSync(join(repo, "package.json"), JSON.stringify({ private: true, type: "module", scripts }) + "\n");
  for (const file of readdirSync(source, { recursive: true })) {
    if (!file.endsWith(".in")) continue;
    const target = join(repo, file.slice(0, -3));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(join(source, file)));
  }
  const git = (...args) => execFileSync("git", args, {
    cwd: repo,
    env: { PATH: process.env.PATH, HOME: dirname(repo), GIT_CONFIG_NOSYSTEM: "1" },
  });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "Start");
  return readFileSync(join(source, "prompt.md"), "utf8").trim();
}
