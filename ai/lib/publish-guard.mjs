// Decides whether a shell command may publish, by publish-rules.txt. Reads the hook
// JSON of Claude Code or Codex on stdin, exits 2 with one line on stderr to refuse,
// and 0 otherwise.
//
// A net for honest mistakes, not a wall: a program that publishes on its own, or a
// script that another script calls, is not seen.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { eachCommand, known, move } from "./shell-commands.mjs";

const rules = { owner: "", holds: new Map() };
for (const line of readFileSync(new URL("publish-rules.txt", import.meta.url), "utf8").split(/\r?\n/)) {
  const [kind, first, repo, date, ...words] = line.trim().split(/\s+/);
  if (kind === "owner") rules.owner = first.toLowerCase();
  if (kind === "hold" && first === "push") rules.holds.set(repo.toLowerCase(), `${date}, "${words.join(" ")}"`);
}
if (!rules.owner) throw new Error("publish-rules.txt names no owner");

function refuse(why, question) {
  const next = question ? ` Do not work around this. Ask 대협: "${question}" After a yes, give 대협 the command to run; this check has no override.` : "";
  console.error(`[publish-guard] Blocked: ${why}${next}`);
  process.exit(2);
}

// ── Where a command writes ────────────────────────────────────────────────────

const git = (dir, ...args) => {
  try { return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; }
};
const isUrl = (word) => /^[a-z][a-z+]*:\/\//i.test(word) || (/^[^/\\]+:/.test(word) && !/^[a-z]:[\\/]/i.test(word));

// "owner/repo" on GitHub, "" for a place on this machine, undefined when unclear.
function repository(url) {
  if (/^([./]|file:)/i.test(url)) return "";
  if (!known(url)) return undefined;
  if (!isUrl(url)) return "";
  const [, path] = /^(?:(?:https?|ssh|git):\/\/(?:[^@/]*@)?(?:www\.|ssh\.)?github\.com(?::\d+)?\/+|(?:[^@/]*@)?github\.com:\/*)([^/]+\/[^/]+?)(?:\.git)?\/*$/i.exec(url) ?? [];
  return path ?? `${url.replace(/^([a-z+]+:\/\/)?([^@/]*@)?/i, "").split(/[/:]/)[0]} (not GitHub)`;
}

// Every remote of a checkout, for one of "(fetch)" and "(push)".
const remotes = (dir, use) => (dir ? git(dir, "remote", "-v").split("\n").filter((line) => line.endsWith(use)).map((line) => repository(line.split(/\s+/)[1])) : [undefined]);

function pushTargets(remote, s) {
  if (known(remote) && isUrl(remote)) return [repository(git(s.cwd ?? homedir(), "ls-remote", "--get-url", remote) || remote)];
  if (/^[./]/.test(remote ?? "")) return [""];
  if (!s.cwd || s.shared.changesRemotes) return [undefined];
  if (remote === undefined) {
    const config = (key) => git(s.cwd, "config", "--get", key), branch = git(s.cwd, "symbolic-ref", "--short", "-q", "HEAD");
    remote = config(`branch.${branch}.pushRemote`) || config("remote.pushDefault") || config(`branch.${branch}.remote`) || "origin";
  }
  // Computed inside a script, the target is one of those its checkout can push to.
  if (!known(remote)) return s.inScript ? remotes(s.cwd, "(push)") : [undefined];
  const urls = git(s.cwd, "remote", "get-url", "--push", "--all", remote);
  return urls ? urls.split("\n").map(repository) : [existsSync(resolve(s.cwd, remote)) ? "" : undefined];
}

function judge(action, targets, destroys, advice) {
  if (!targets.length || targets.includes(undefined)) refuse(`it is not clear which repository \`${action}\` writes to. ${advice}`);
  const published = targets.filter(Boolean), names = published.join(", ");
  if (published.length && destroys) refuse(`\`${action}\` ${destroys} on ${names}, which cannot be undone.`, `되돌릴 수 없는 명령인데 실행해도 될까요? ${action} (${names})`);
  if (published.some((target) => target.split("/")[0].toLowerCase() !== rules.owner)) refuse(`\`${action}\` writes to ${names}, which 대협 does not own.`, `대협의 저장소가 아닌 곳에 쓰는 명령인데 실행해도 될까요? ${action} (${names})`);
  const held = action === "git push" && published.find((target) => rules.holds.has(target.toLowerCase()));
  if (held) refuse(`pushes to ${held} are on hold (대협, ${rules.holds.get(held.toLowerCase())}). Leave the commits local and go on.`);
}

// ── What publishes ────────────────────────────────────────────────────────────

function runGit(args, s) {
  let cwd = s.vars.GIT_DIR ? null : s.cwd;
  while (/^-/.test(args[0] ?? "")) {
    const flag = args.shift(), value = /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(flag) ? args.shift() : undefined;
    if (flag === "-C") cwd = move(cwd, value);
    if (flag.startsWith("--git-dir")) cwd = null;
  }
  if (args[0] === "remote" && /^(add|set-url|rename)$/.test(args[1])) s.shared.changesRemotes = true;
  if (args[0] !== "push") return;

  const flags = [], words = [];
  let remote;
  for (let i = 1; i < args.length; i++) {
    if (/^(-o|--push-option|--receive-pack|--exec)$/.test(args[i])) i++;
    else if (args[i] === "--repo") remote = args[++i];
    else if (args[i].startsWith("--repo=")) remote = args[i].slice(7);
    else (/^-./.test(args[i]) ? flags : words).push(args[i]);
  }
  const has = (pattern) => flags.some((flag) => pattern.test(flag));
  if (has(/^(-[a-z0-9]*n[a-z0-9]*|--dry-run|-h|--help)$/i)) return;
  remote = words.shift() ?? remote;
  const forces = has(/^(-[a-z0-9]*f[a-z0-9]*|--force|--force-with-lease(=.*)?|--mirror|--prune)$/i) || words.some((ref) => ref.startsWith("+"));
  const deletes = has(/^(-[a-z0-9]*d[a-z0-9]*|--delete)$/i) || words.some((ref) => /^:./.test(ref));
  judge("git push", pushTargets(remote, { ...s, cwd }), forces ? "overwrites history" : deletes && "deletes a branch or tag",
    "Run the push as its own command and write the place out: `git -C <absolute path> push <remote> <branch>`.");
}

const GH_LOCAL = /^(auth|config|alias|extension|completion|search|browse|status|attestation|help|version)$/;
const GH_READS = /^(list|view|status|diff|checks|checkout|clone|download|watch|search|verify|verify-asset|logs?|get|set-default|help)$/;
const GH_ON_REPOSITORY = /^(issue|pr|release|repo|label|workflow|run|cache|secret|variable|ruleset|discussion)$/;

function runGh(args, s) {
  const isApi = args.includes("api"), words = [], fields = [], seen = new Set();
  let repo = s.vars.GH_REPO ?? process.env.GH_REPO, method;
  for (let i = 0; i < args.length; i++) {
    const [, flag, inline] = /^(--[a-z-]+|-[RXfF](?=.))=?([^]*)$/.exec(args[i]) ?? [, args[i], ""];
    const value = () => inline || (args[++i] ?? "");
    if (/^(-R|--repo)$/.test(flag)) repo = value();
    else if (isApi && /^(-X|--method)$/.test(flag)) method = value();
    else if (isApi && /^(-[fF]|--field|--raw-field|--input)$/.test(flag)) fields.push(value());
    else if (isApi && /^(-[Hqtp]|--header|--jq|--template|--preview|--cache|--hostname)$/.test(flag)) value();
    else if (/^-./.test(flag)) seen.add(flag);
    else words.push(args[i]);
  }
  const [group, verb, object] = words;
  if (!group || !verb || seen.has("-h") || seen.has("--help") || GH_LOCAL.test(group) || (!isApi && GH_READS.test(verb))) return;

  const here = () => remotes(s.cwd, s.inScript ? "(push)" : "(fetch)");
  const named = (text) => (known(text) ? [/^(?:https:\/\/)?(?:github\.com\/)?([^/\s]+\/[^/\s]+?)(?:\.git)?$/i.exec(text)?.[1]] : s.inScript ? here() : [undefined]);
  const advice = "Name the repository in the command itself: `gh <command> -R <owner>/<repo>`.";
  if (isApi) {
    method = (method ?? (fields.length ? "POST" : "GET")).toUpperCase();
    const reads = verb === "graphql" && fields.every((field) => known(field) && !/\bmutation\b|^query=@/.test(field));
    if (method === "GET" || reads) return;
    const [, path] = /^\/?repos\/([^/]+\/[^/?]+)/.exec(verb) ?? [];
    const destroys = method === "DELETE" ? "deletes something" : fields.includes("force=true") && "overwrites history";
    return judge(`gh api -X ${method}`, !path ? [undefined] : /^[{:]/.test(path) ? here() : named(path), destroys, advice);
  }
  const action = known(verb) ? `gh ${group} ${verb}` : `gh ${group}`;
  // These act on the account or change who sees a repository.
  if (!GH_ON_REPOSITORY.test(group) || (group === "repo" && (seen.has("--visibility") || !/^(edit|sync|delete)$/.test(verb))))
    refuse(`대협 has not agreed to \`${action}\` in advance.`, `미리 허락하신 일이 아닌데 실행해도 될까요? ${action}`);
  // An address of an issue or pull request wins over -R.
  const linked = words.slice(2).flatMap((word) => /^https:\/\/github\.com\/([^/]+\/[^/]+)\/./.exec(word)?.[1] ?? []);
  const targets = repo !== undefined ? named(repo) : group === "repo" && object ? named(object) : linked.length ? [] : here();
  const deletesBranch = group === "pr" && (seen.has("-d") || seen.has("--delete-branch"));
  judge(action, [...targets, ...linked], /^delete/.test(verb) ? "deletes something" : deletesBranch && "deletes a branch", advice);
}

const REGISTRY = { npm: "publish", pnpm: "publish", yarn: "publish", bun: "publish", cargo: "publish", gem: "push", docker: "push", podman: "push", twine: "upload" };

const input = JSON.parse(readFileSync(0, "utf8"));
eachCommand(input.tool_input?.command ?? "", input.cwd, (name, args, s) => {
  if (name === "git") runGit(args, s);
  else if (name === "gh") runGh(args, s);
  else if (REGISTRY[name] && args.find((arg) => !/^-/.test(arg)) === REGISTRY[name] && !args.includes("--dry-run"))
    refuse(`대협 has not agreed to \`${name} ${REGISTRY[name]}\` in advance.`, `패키지를 공개하는 명령인데 실행해도 될까요? ${name} ${REGISTRY[name]}`);
});
