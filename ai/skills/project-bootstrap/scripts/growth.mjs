#!/usr/bin/env node
// Names the one device a growing repository needs next, with the number that says so. It reads
// git history and tracked files, writes nothing, and prints nothing for a small repository or
// when every crossed signal is recorded there. references/growth.md explains the numbers.
//
//   node growth.mjs [directory]
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DAYS = 28;
export const LIMITS = { "main-gate": 100, review: 600, "merge-line": 400, "os-matrix": 2, "stronger-tests": 5 };

const CODE = "c cc cjs cpp cs css dart ex go h hpp html java js jsx kt lua m mjs mm php ps1 py qml rb rs scala sh sql svelte swift ts tsx vue zig".split(" ");
const isCode = (file) => CODE.includes(file.slice(file.lastIndexOf(".") + 1));
/** Tests change with every fix, and tests cannot judge a stylesheet. */
const isTestable = (file) => !/(^|[/._-])(tests?|specs?|fixtures?)([/._-]|$)|\.(css|html)$/i.test(file);
const CI = [".github/workflows", ".gitlab-ci.yml", ".circleci", "azure-pipelines.yml"];
const SYSTEMS = {
  Windows: { host: "win32", runner: /windows-[\w.]+/, code: String.raw`target_os *= *"windows"|cfg\((not\()?windows|["']win32["']|_WIN32|go:build .*windows|GOOS [!=]= "windows"` },
  macOS: { host: "darwin", runner: /macos-[\w.]+|^\s*macos:/m, code: String.raw`target_os *= *"macos"|["']darwin["']|__APPLE__|go:build .*darwin|GOOS [!=]= "darwin"` },
  Linux: { host: "linux", runner: /ubuntu-[\w.]+|linux/, code: String.raw`target_os *= *"linux"|["']linux["']|__linux__|go:build .*linux|GOOS [!=]= "linux"` },
};

function git(root, args, accepted = [0]) {
  const run = spawnSync("git", ["-C", root, "-c", "core.quotePath=false", "-c", "color.ui=false", ...args], { encoding: "utf8", maxBuffer: 1 << 28 });
  if (run.error || !accepted.includes(run.status)) throw new Error(`git ${args[0]}: ${run.error?.message ?? run.stderr.trim()}`);
  return run.stdout;
}
const lines = (text) => text.split("\n").filter(Boolean);
/** git grep exits 1 when nothing matches. */
const grep = (root, ...args) => lines(git(root, ["grep", "-I", "-E", ...args], [0, 1]));

function defaultBranch(root) {
  for (const ref of ["refs/remotes/origin/HEAD", "refs/heads/main", "refs/heads/master"]) {
    if (git(root, ["rev-parse", "-q", "--verify", `${ref}^{commit}`], [0, 1])) return ref;
  }
  return null;
}

/** Commits, days with a commit, new code lines and `fix` commits for each code file. */
function history(root, ref) {
  const seen = { commits: 0, days: new Set(), added: 0, fixes: new Map() };
  let fix = false;
  for (const line of lines(git(root, ["log", ref, `--since=${DAYS}.days`, "--no-merges", "--numstat", "--format=%x01%cs %s"]))) {
    if (line.startsWith("\x01")) {
      seen.commits += 1;
      seen.days.add(line.slice(1, 11));
      fix = /^(bug|hot)?fix(e[sd]|ing)?\b/i.test(line.slice(12));
      continue;
    }
    const [added, , name] = line.split("\t");
    const file = name.replace(/\{.* => (.*)\}/, "$1").replace(/^.* => /, "").replace("//", "/");
    if (!isCode(file)) continue;
    seen.added += Number(added) || 0;
    if (fix && isTestable(file)) seen.fixes.set(file, (seen.fixes.get(file) ?? 0) + 1);
  }
  return seen;
}

function branchesInProgress(root, ref) {
  const own = ref === "refs/remotes/origin/HEAD" ? git(root, ["symbolic-ref", ref]).trim().replace("refs/remotes/origin/", "") : ref.replace("refs/heads/", "");
  const since = Date.now() / 1000 - 7 * 86400;
  const tips = lines(git(root, ["for-each-ref", `--no-merged=${ref}`, "--format=%(committerdate:unix) %(objectname) %(refname)", "refs/heads", "refs/remotes"]))
    .map((line) => line.split(" "))
    .filter(([date, , name]) => Number(date) > since && name !== `refs/heads/${own}`);
  return new Set(tips.map(([, tip]) => tip)).size;
}

/** For each system no check runs on, how many code files branch for it. */
function untestedSystems(root) {
  const runners = grep(root, "-h", "(windows|macos|ubuntu|linux)", "--", ...CI).join("\n");
  const code = CODE.map((extension) => `*.${extension}`);
  return Object.entries(SYSTEMS)
    .filter(([, { host, runner }]) => host !== process.platform && !runner.test(runners))
    .map(([name, system]) => ({ name, files: grep(root, "-l", system.code, "--", ...code).length }))
    .filter(({ files }) => files >= LIMITS["os-matrix"]);
}

/** What the project's documents say it has or refused: `- growth:<device> installed|declined at <number> (<date>)`. */
function records(root) {
  const found = {};
  for (const line of grep(root, "-h", "^[-*] growth:[a-z-]+ (installed|declined) at [0-9,]+ \\([0-9-]+\\)", "--", "*.md")) {
    const [, device, state, number] = line.match(/growth:([a-z-]+) (installed|declined) at ([\d,]+)/);
    found[device] = { state, at: Number(number.replaceAll(",", "")), minutes: Number(line.match(/full check (\d+) min/)?.[1] ?? 0) };
  }
  return found;
}

/** The report for the repository around a directory, or "" when it has nothing to say. */
export function growth(directory) {
  const root = git(directory, ["rev-parse", "--show-toplevel"]).trim();
  const ref = defaultBranch(root);
  if (!ref) return "";
  const { commits, days, added, fixes } = history(root, ref);
  if (commits < LIMITS["main-gate"]) return "";

  const known = records(root);
  const perDay = (total) => Math.round(total / days.size);
  const landings = perDay(Number(git(root, ["rev-list", "--count", "--first-parent", `--since=${DAYS}.days`, ref])));
  const minutes = known["main-gate"]?.minutes ?? 0;
  const branches = branchesInProgress(root, ref);
  const systems = untestedSystems(root);
  const [hot = "", repairs = 0] = [...fixes].sort((a, b) => b[1] - a[1])[0] ?? [];

  // In the order in which each one makes the next worth having.
  const signals = [
    ["main-gate", commits, `${commits} commits on the default branch in ${DAYS} days`],
    ["review", perDay(added), `${perDay(added)} new code lines a working day`],
    ["merge-line", branches < 2 ? 0 : landings * minutes, `${branches} branches in progress, and ${landings} landings a working day × a ${minutes}-minute full check = ${landings * minutes} minutes`],
    ["os-matrix", Math.max(0, ...systems.map(({ files }) => files)), `${systems.map(({ name, files }) => `${files} code files branch for ${name}`).join(" and ")}, where no check runs`],
    ["stronger-tests", repairs, `${hot} changed in ${repairs} fix commits in ${DAYS} days`],
  ];
  const crossed = signals.filter(([device, number]) => {
    const { state, at } = known[device] ?? {};
    return number >= LIMITS[device] && state !== "installed" && !(state === "declined" && number < 2 * at);
  });
  if (!crossed.length) return "";
  const describe = ([device, , words]) => `${device}: ${words} (threshold ${LIMITS[device]})`;
  const [next, ...rest] = crossed;
  return [
    `Next device for this repository: ${describe(next)}`,
    ...(rest.length ? [`Also past the threshold, for later: ${rest.map(describe).join("; ")}`] : []),
    `Read ${fileURLToPath(new URL("../references/growth.md", import.meta.url))} before proposing it.`,
    "",
  ].join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  process.stdout.write(growth(process.argv[2] ?? "."));
}
