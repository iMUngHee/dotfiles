// The `pm` executable: what the skills run instead of repeating the setup.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, normalize } from "node:path";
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

test("pm installs missing packages in its own folder and nowhere else", async (t) => {
  const dir = await tempDir(t);
  const [skill, bin, cwd] = [join(dir, "skill"), join(dir, "bin"), join(dir, "cwd")];
  for (const path of [skill, bin, cwd]) await mkdir(path);
  await copyFile(join(here, "pm"), join(skill, "pm"));
  const npm = (script: string) => writeFile(join(bin, "npm"), `#!/usr/bin/env bash\necho "npm $*"\n${script}\n`, { mode: 0o755 });
  const env = { PATH: `${bin}${delimiter}${process.env.PATH}` };

  await npm("exit 3");
  const failed = run(join(skill, "pm"), ["list"], cwd, env);
  assert.notEqual(failed.code, 0);
  assert.equal(failed.out, "");

  await npm(`mkdir -p node_modules/tsx/dist && echo 'console.log(JSON.stringify(process.argv.slice(2)))' > node_modules/tsx/dist/cli.mjs`);
  const installed = run(join(skill, "pm"), ["list", "a b"], cwd, env);
  assert.equal(installed.code, 0, installed.err);
  const [script, ...rest] = JSON.parse(installed.out);
  assert.deepEqual([normalize(script), ...rest], [join(skill, "src", "cli.ts"), "list", "a b"], "stdout holds only the CLI's output");
  assert.match(installed.err, /npm ci/);
  assert.deepEqual(await readdir(cwd), []);

  await npm("exit 3");
  assert.equal(run(join(skill, "pm"), ["list"], cwd, env).code, 0, "installed packages are not installed again");
});
