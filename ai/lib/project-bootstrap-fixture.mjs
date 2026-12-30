// Throwaway repositories carrying the project-bootstrap gate, for the
// project-bootstrap-*.test.mjs files.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const gateAsset = new URL("../skills/project-bootstrap/assets/check.sh", import.meta.url);
const hookAsset = new URL("../skills/project-bootstrap/assets/pre-push", import.meta.url);
// /bin/bash is 3.2 on macOS; the assets must run there. Native Windows Node
// cannot spawn that path, so it gets Git's bash.exe.
export const BASH = process.platform === "win32"
  ? path.join(spawnSync("bash", ["-c", 'cygpath -w "$(dirname "$BASH")"'], { encoding: "utf8" }).stdout.trim(), "bash.exe")
  : "/bin/bash";
const gitVars = {
  GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid",
  GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid",
  GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
};
export const vars = (extra = {}) => ({ ...process.env, ...gitVars, ...extra });

export const PASSING_CONFIG = `tool_versions() { echo fixture-tools; }
register_checks() {
  check lint fast "run the linter" -- true
}
`;

export function gateRepo(t, { config = PASSING_CONFIG, files = {}, branch = "main", objectFormat } = {}) {
  const root = fs.mkdtempSync(path.join(tmpdir(), "gate-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const at = (name) => path.join(root, name);
  const put = (name, data) => {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), data);
  };
  const git = (...args) => {
    const r = spawnSync("git", args, { cwd: root, env: vars(), encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git("init", "-q", "-b", branch, ...(objectFormat ? [`--object-format=${objectFormat}`] : []));
  put("scripts/check.sh", fs.readFileSync(gateAsset));
  put(".githooks/pre-push", fs.readFileSync(hookAsset));
  fs.chmodSync(at("scripts/check.sh"), 0o755);
  fs.chmodSync(at(".githooks/pre-push"), 0o755);
  put("scripts/check-config.sh", config);
  for (const [name, data] of Object.entries(files)) put(name, data);
  git("add", "-A");
  git("commit", "-qm", "init");
  const run = (args = [], extra = {}) =>
    spawnSync(BASH, [at("scripts/check.sh"), ...args], { cwd: root, env: vars(extra), encoding: "utf8" });
  const commit = (message) => { git("add", "-A"); git("commit", "-qm", message); };
  return { root, at, put, git, run, commit };
}

// A gate whose fast tier passes and whose full tier fails while the file "broken" is there.
export const TIERED_CONFIG = `tool_versions() { echo t; }
register_checks() {
  check quick fast "none" -- true
  check thorough full "remove the file broken" -- test ! -e broken
}
`;
/** gateRepo with a bare origin it has pushed to, and the hook on. */
export function withRemote(t, options = {}) {
  const g = gateRepo(t, { config: TIERED_CONFIG, ...options });
  const remote = `${g.root}-remote`;
  t.after(() => fs.rmSync(remote, { recursive: true, force: true }));
  g.git("init", "-q", "--bare", "-b", options.branch ?? "main", remote);
  g.git("remote", "add", "origin", remote);
  g.git("push", "-q", "-u", "origin", "HEAD");
  g.git("remote", "set-head", "origin", "--auto");
  g.git("config", "core.hooksPath", ".githooks");
  return { ...g, remote };
}

export const out = (r) => r.stdout + r.stderr;
export const esc = (s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

const TSV_HEAD = "# id\tere\tallow\tmode\tdeadline\treason\tfix\n";
export const tsv = (...rows) => TSV_HEAD + rows.map((r) => r.join("\t")).join("\n") + "\n";

export const RULES_CONFIG = (ruleFiles) => `tool_versions() { echo fixture-tools; }
register_checks() {
  check lint fast "run the linter" -- true
}
${ruleFiles === undefined ? "" : `rule_files() {\n${ruleFiles}\n}\n`}`;
