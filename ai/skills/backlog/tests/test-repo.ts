// Fixtures shared by the tests that need a real repository and a reserved plan.
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ensureManagedWorktree, stagePlan } from "../../../lib/worktree.mjs";

export async function initRepo(root: string): Promise<void> {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  await writeFile(join(root, "README.md"), "x\n");
  git("add", "README.md");
  git("commit", "-m", "init");
}

/** Does what /design does before `pm persist`: a worktree, then the staged plan. */
export async function reservePlan(root: string, id: string, o: { body?: string; pmLoop?: boolean; branch?: string; worktree?: string } = {}) {
  const worktree = await ensureManagedWorktree({ root, id, base: "main", branch: o.branch, worktree: o.worktree });
  const content = `---\nid: ${id}\nstatus: draft\npm_loop: ${o.pmLoop ?? true}\nbase_branch: main\nbase_commit: ${worktree.base_commit}\nbranch: ${worktree.branch}\nworktree: ${worktree.worktree}\n---\n${o.body ?? `# ${id}\n`}`;
  await stagePlan({ root, id, content });
  return { plan: `.agents/plans/2026-06-22-${id}.md`, content, cwd: worktree.execution_root as string };
}
