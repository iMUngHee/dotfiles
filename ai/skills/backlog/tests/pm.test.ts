// The `pm` executable: what the skills run instead of repeating the setup.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { initRepo } from "./test-repo.ts";

const here = dirname(dirname(fileURLToPath(import.meta.url)));

async function tempDir(t: TestContext): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pm-bin-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function run(pm: string, args: string[], cwd: string, env: Record<string, string> = {}) {
  const { PM_ROOT: _, ...outer } = process.env;
  const result = spawnSync("bash", [pm, ...args], { cwd, encoding: "utf8", env: { ...outer, ...env } });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

test("pm uses the repository of the current folder, or PM_ROOT", async (t) => {
  const dir = await tempDir(t);
  const [one, two] = [join(dir, "one"), join(dir, "two")];
  for (const repo of [one, two]) {
    await mkdir(join(repo, "sub dir"), { recursive: true });
    await initRepo(repo);
  }
  const pm = join(here, "pm");
  accessSync(pm, constants.X_OK);

  assert.equal(run(pm, ["task", "create", "ONE"], join(one, "sub dir")).code, 0);
  assert.equal(run(pm, ["add", "first", "Two words", "--task", "ONE"], one).code, 0);
  assert.match(run(pm, ["list"], one).out, /ONE\/first — Two words/);
  assert.match(run(pm, ["list"], two, { PM_ROOT: one }).out, /ONE\/first/);
  assert.doesNotMatch(run(pm, ["list"], two).out, /ONE\/first/);
  assert.equal(run(pm, ["get", "absent"], one).code, 1, "the exit code is the CLI's");
});

test("pm works through the link that deploys the skill", async (t) => {
  const dir = await tempDir(t);
  await initRepo(dir);
  await symlink(here, join(dir, "skill"), "junction");
  const result = run(join(dir, "skill", "pm"), ["list", "--json"], dir);
  assert.equal(result.code, 0, result.err);
  assert.ok(JSON.parse(result.out));
});

test("pm passes the Git root and arguments to Node without installing packages", async (t) => {
  const dir = await tempDir(t);
  const [skill, bin, repo] = [join(dir, "skill"), join(dir, "bin"), join(dir, "repo")];
  await mkdir(join(skill, "src"), { recursive: true });
  await mkdir(bin);
  await mkdir(repo);
  await initRepo(repo);
  await copyFile(join(here, "pm"), join(skill, "pm"));
  await writeFile(join(bin, "npm"), "#!/usr/bin/env bash\nexit 3\n", { mode: 0o755 });
  await writeFile(join(skill, "src", "cli.ts"), `
    const args: string[] = process.argv.slice(2);
    console.log(JSON.stringify([process.env.PM_ROOT, ...args]));
  `);

  const result = run(join(skill, "pm"), ["list", "a b"], repo, { PATH: `${bin}${delimiter}${process.env.PATH}` });
  assert.equal(result.code, 0, result.err);
  const [root, ...args] = JSON.parse(result.out);
  assert.equal(await realpath(root), await realpath(repo));
  assert.deepEqual(args, ["list", "a b"]);
  assert.deepEqual((await readdir(skill)).sort(), ["pm", "src"]);
});
