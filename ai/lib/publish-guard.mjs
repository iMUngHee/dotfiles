// Decides whether a shell command may publish, by publish-rules.txt. Reads the hook
// JSON of Claude Code or Codex on stdin, exits 2 with one line on stderr to refuse,
// and 0 otherwise.
//
// A net for honest mistakes, not a wall: a program that publishes on its own, or a
// script that another script calls, is not seen.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { eachCommand, known, move } from "./shell-commands.mjs";

const input = JSON.parse(readFileSync(0, "utf8"));
const [prefix, quote, quoted] = /^\s*PUBLISH_OK=(?:'([^']*)'|"([^"]*)")\s*(?:;\s*|\s)/.exec(input.tool_input?.command ?? "") ?? [""];
const command = (input.tool_input?.command ?? "").slice(prefix.length).trim();
const DAY = 864e5;

const rules = { owner: "", holds: new Map(), temporary: [] };
for (const line of readFileSync(new URL("publish-rules.txt", import.meta.url), "utf8").split(/\r?\n/)) {
  const [kind, first, repo, date, ...words] = line.trim().split(/\s+/);
  if (kind === "owner") rules.owner = first.toLowerCase();
  if (kind === "temporary" && first === "branch" && repo) rules.temporary.push(repo);
  if (kind === "hold" && first === "push") rules.holds.set(repo.toLowerCase(), `${date}, "${words.join(" ")}"`);
}
if (!rules.owner) throw new Error("publish-rules.txt names no owner");

// With a question, 대협 can agree: the same command then goes through behind the
// answer. Returns only in that case.
function refuse(why, question, { orderCounts = false } = {}) {
  const answer = (quote ?? quoted ?? "").trim(), record = recordOf(why), asked = question && askedAt(record);
  // The answer has to be newer than the refusal. Where orderCounts, a line long enough to
  // say what it is about may also be the order that led to the command.
  const mustBeNewer = !orderCounts || answer.length < 8;
  if (question && answer && wordsSince(mustBeNewer ? asked : Date.now() - DAY, { discord: orderCounts }).includes(answer)) {
    // The same text run again later may destroy something else, so it is asked again.
    if (!orderCounts) rmSync(record, { force: true });
    return;
  }
  const no = prefix && question ? ` 대협 has not written the line "${answer}" ${mustBeNewer ? "since this was refused" : "in the last day"}.` : "";
  const next = question ? ` Do not work around this. Ask 대협 in plain text ${orderCounts ? "or on Discord" : "in the terminal, since an answer on Discord does not count here"}. A picked option is not recorded. Show the whole command: "${question}" After a yes, run the same command in the same folder behind the answer: PUBLISH_OK='<one whole line of it, unchanged>'; <command>${orderCounts ? "" : " (one run per answer)"}` : "";
  console.error(`[publish-guard] Blocked: ${why}${no}${next}`);
  process.exit(2);
}

// The empty file whose age says when this command was refused for this reason.
function recordOf(why) {
  const folder = join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"), "publish-guard");
  return join(folder, createHash("sha256").update(JSON.stringify([command, input.cwd, why])).digest("hex"));
}

// When it was first refused within the last day, or Infinity when that is only now, so
// that no answer can be newer.
function askedAt(record) {
  const time = statSync(record, { throwIfNoEntry: false })?.mtimeMs;
  if (time > Date.now() - DAY) return time;
  // Without the record the refusal stands and no newer answer can be recognized.
  try { mkdirSync(dirname(record), { recursive: true }); writeFileSync(record, ""); } catch {}
  return Infinity;
}

// The lines 대협 typed into either tool, wrote on Discord or sent with a button there.
// In pager, "human" alone also marks what an agent wrote in a turn a person started.
// Without `discord` only the terminal counts: a row from Discord does not always say which
// account answered, and never whether the command stood in what it answered.
function wordsSince(time, { discord }) {
  const rows = (read) => { try { return read().split("\n").filter(Boolean).map((line) => JSON.parse(line)); } catch { return []; } };
  const typed = (...path) => rows(() => readFileSync(join(homedir(), ...path), "utf8"));
  const mail = !discord ? [] : rows(() => execFileSync("pager", ["export"], { encoding: "utf8", maxBuffer: 1e9, stdio: ["ignore", "pipe", "ignore"] }));
  return [
    ...typed(".claude", "history.jsonl").map((row) => [row.timestamp, row.display]),
    ...typed(".codex", "history.jsonl").map((row) => [row.ts * 1000, row.text]),
    ...mail.filter((row) => row.origin === "human" && row.src_peer === "discord" && /^meolli (message|action) /.test(row.body))
      .map((row) => [Date.parse(row.created_at), row.body.match(/(?<=^> ).+|(?<="(?:choice|text)":")[^"]*/gm)?.join("\n") ?? ""]),
  ].filter(([at]) => at > time).flatMap(([, text]) => text.split("\n").map((line) => line.trim()));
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
function remotes(dir, use) {
  const lines = dir ? git(dir, "remote", "-v").split("\n").filter(Boolean) : [""];
  return lines.flatMap((line) => {
    // A partial clone adds its filter to the line: `... (fetch) [blob:none]`.
    const [, url, kind] = /^[^\t]*\t(.*) (\(fetch\)|\(push\))( \[.*\])?$/.exec(line) ?? [];
    return url === undefined ? [undefined] : kind === use ? [repository(url)] : [];
  });
}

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
  const foreign = published.some((target) => target.split("/")[0].toLowerCase() !== rules.owner);
  if (published.length && destroys) refuse(`\`${action}\` ${destroys} on ${names}, which cannot be undone.`, `되돌릴 수 없는 명령인데 실행해도 될까요? ${action} (${names}${foreign ? ", 대협의 저장소가 아님" : ""})`);
  else if (foreign) refuse(`\`${action}\` writes to ${names}, which 대협 does not own.`, `대협의 저장소가 아닌 곳에 쓰는 명령인데 실행해도 될까요? ${action} (${names})`, { orderCounts: true });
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
  const isTemporary = (ref) => {
    const branch = ref.replace(/^\+?([^:]*:)?(refs\/heads\/)?/, "");
    return known(ref) && !/^(main|master)$/.test(branch) && rules.temporary.some((start) => branch.startsWith(start)) && !git(cwd, "tag", "-l", branch);
  };
  const onlyTemporary = words.length > 0 && words.every(isTemporary) && !has(/^--(mirror|prune|all|branches|tags|follow-tags)$/);
  judge("git push", pushTargets(remote, { ...s, cwd }), !onlyTemporary && (forces ? "overwrites history" : deletes && "deletes a branch or tag"),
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
    return refuse(`대협 has not agreed to \`${action}\` in advance.`, `미리 허락하신 일이 아닌데 실행해도 될까요? ${action}`);
  // An address of an issue or pull request wins over -R.
  const linked = words.slice(2).flatMap((word) => /^https:\/\/github\.com\/([^/]+\/[^/]+)\/./.exec(word)?.[1] ?? []);
  const targets = repo !== undefined ? named(repo) : group === "repo" && object ? named(object) : linked.length ? [] : here();
  const deletesBranch = group === "pr" && (seen.has("-d") || seen.has("--delete-branch"));
  judge(action, [...targets, ...linked], /^delete/.test(verb) ? "deletes something" : deletesBranch && "deletes a branch", advice);
}

const REGISTRY = { npm: "publish", pnpm: "publish", yarn: "publish", bun: "publish", cargo: "publish", gem: "push", docker: "push", podman: "push", twine: "upload" };

// Codex gives the folder of this very command, but for one that runs on another
// machine it gives the folder here.
eachCommand(command, input.tool_target_is_remote ? null : input.cwd, (name, args, s) => {
  if (name === "git") runGit(args, s);
  else if (name === "gh") runGh(args, s);
  else if (REGISTRY[name] && args.find((arg) => !/^-/.test(arg)) === REGISTRY[name] && !args.includes("--dry-run"))
    refuse(`대협 has not agreed to \`${name} ${REGISTRY[name]}\` in advance.`, `패키지를 공개하는 명령인데 실행해도 될까요? ${name} ${REGISTRY[name]}`);
});
