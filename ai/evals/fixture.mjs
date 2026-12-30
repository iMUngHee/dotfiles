import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const cases = join(import.meta.dirname, "cases");
export const names = readdirSync(cases, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();

// Links and special files are refused, or left out and listed in `skipped` when it is given.
export function copyFiles(source, dest, skipped) {
  cpSync(source, dest, {
    recursive: true,
    filter(path) {
      const entry = lstatSync(path);
      if (entry.isFile() || entry.isDirectory()) return true;
      if (!skipped) throw new Error("Only regular files and directories are supported");
      skipped.push(relative(dirname(source), path));
      return false;
    },
  });
}

export function fixture(name, repo, external) {
  const source = external ?? join(cases, name);
  mkdirSync(repo);
  if (external) {
    if (existsSync(join(source, "repo", ".git"))) throw new Error("Supply a starter without .git");
    copyFiles(join(source, "repo"), repo);
    if (existsSync(join(source, "bin"))) copyFiles(join(source, "bin"), join(dirname(repo), "bin"));
  } else {
    const scripts = { test: "node --test" };
    if (name === "wake") Object.assign(scripts, { start: "node bin/app.js", bench: "node bench/start.js" });
    writeFileSync(join(repo, "package.json"), JSON.stringify({ private: true, type: "module", scripts }) + "\n");
    for (const file of readdirSync(source, { recursive: true })) {
      if (!file.endsWith(".in")) continue;
      const target = join(repo, file.slice(0, -3));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, readFileSync(join(source, file)));
    }
  }
  const git = (...args) => execFileSync("git", args, {
    cwd: repo,
    env: { PATH: process.env.PATH, HOME: dirname(repo), GIT_CONFIG_NOSYSTEM: "1" },
  });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "Start");
  return readFileSync(join(source, "prompt.txt"), "utf8").trim();
}
