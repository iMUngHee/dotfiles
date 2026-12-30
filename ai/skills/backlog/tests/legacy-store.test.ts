// A repository that still holds the store format before tasks/ is refused by every entry
// point, before anything is written. Run: node ./node_modules/tsx/dist/cli.mjs tests/legacy-store.test.ts
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { archivePlans } from "../src/archive.ts";

const HERE = dirname(dirname(fileURLToPath(import.meta.url)));
const ENGINE = join(HERE, "..", "..", "lib", "worktree.mjs");
const node = (script: string[], root: string) =>
  spawnSync(process.execPath, script, { cwd: root, encoding: "utf8", env: { ...process.env, PM_ROOT: root } });
const pm = (root: string, ...args: string[]) =>
  node([join(HERE, "node_modules", "tsx", "dist", "cli.mjs"), join(HERE, "src", "cli.ts"), ...args], root);

const ROADMAP = "---\nproject: t\n---\n# t — Backlog\n\n## Open\n\n- **old-item** — Old item\n  - Status: open\n";
const INBOX = "# _INBOX — Inbox\n\n- **old-inbox** — Old inbox item\n  - Status: open\n";
const TASK = {
  ".agents/tasks/NEW/task.md": "---\nkey: NEW\ntitle: New\nstatus: active\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\n# NEW\n",
  ".agents/tasks/NEW/backlog.md": "# NEW — Backlog\n\n- **new-item** — New item\n  - Priority: P2\n  - Status: open\n  - Plan: -\n  - Note: \n",
  ".agents/tasks/NEW/closed.md": "# NEW — Closed\n",
};
const STORES: Record<string, Record<string, string>> = {
  "ROADMAP.md only": { ".agents/ROADMAP.md": ROADMAP },
  "the old inbox.md only": { ".agents/inbox.md": INBOX },
  "tasks/ and the old inbox.md": { ...TASK, ".agents/inbox.md": INBOX },
  "tasks/ and ROADMAP.md": { ...TASK, ".agents/ROADMAP.md": ROADMAP },
};

async function snapshot(root: string) {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const files: Record<string, string> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (path.startsWith(join(root, ".git"))) continue;
    files[path] = entry.isFile() ? await readFile(path, "utf8") : "(directory)";
  }
  return {
    files,
    exclude: await readFile(join(root, ".git", "info", "exclude"), "utf8").catch(() => ""),
    branches: git("branch", "--list"),
    worktrees: git("worktree", "list", "--porcelain"),
  };
}

for (const [name, store] of Object.entries(STORES)) {
  test(`a repository with ${name} is refused and left as it was`, async () => {
    const root = await mkdtemp(join(tmpdir(), "legacy-store-"));
    try {
      const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" });
      git("init", "-b", "main");
      git("config", "user.email", "test@example.com");
      git("config", "user.name", "Test");
      git("commit", "--allow-empty", "-m", "init");
      for (const [path, content] of Object.entries(store)) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), content);
      }
      let before = await snapshot(root);
      const problems: string[] = [];
      const check = async (command: string, failed: boolean, output: string) => {
        if (!failed) problems.push(`${command} succeeded: ${output.trim()}`);
        else if (!/unsupported legacy store/.test(output)) problems.push(`${command} gave another reason: ${output.trim()}`);
        const after = await snapshot(root);
        if (!isDeepStrictEqual(after, before)) problems.push(`${command} changed the repository`);
        before = after;
      };
      const run = async (command: string, result: ReturnType<typeof node>) =>
        check(command, result.status !== 0, `${result.stdout}${result.stderr}`);
      await run("pm list", pm(root, "list"));
      await run("pm task create", pm(root, "task", "create", "FRESH", "--title", "Fresh"));
      await run("ensure", node([ENGINE, "ensure", "--root", root, "--id", "fresh", "--base", "main"], root));
      const archived = await archivePlans(root).then(() => "", (error: Error) => error.message);
      await check("archivePlans", archived !== "", archived);
      assert.deepEqual(problems, []);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}
