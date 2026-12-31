// Decides whether a shell command may publish, by publish-rules.txt. Reads the hook
// JSON of Claude Code or Codex on stdin, exits 2 with one line on stderr to refuse,
// and otherwise says "ok" on stdout, without which publish-guard.sh refuses.
//
// A net for honest mistakes, not a wall: a program that publishes on its own, or a
// script that another script calls, is not seen.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { eachCommand, known, move } from "./shell-commands.mjs";

const input = JSON.parse(readFileSync(0, "utf8"));
const [prefix, quote, quoted] = /^\s*PUBLISH_OK=(?:'([^']*)'|"([^"$`\\]*)")\s*(?:;\s*|\s)/.exec(input.tool_input?.command ?? "") ?? [""];
const command = (input.tool_input?.command ?? "").slice(prefix.length).trim();
const DAY = 864e5, WEEK = 7 * DAY;
// The folder here says nothing about a command that runs on another machine.
const folder = input.tool_target_is_remote ? null : input.cwd;

const rules = { owner: "", holds: new Map(), temporary: [] };
for (const line of readFileSync(new URL("publish-rules.txt", import.meta.url), "utf8").split(/\r?\n/)) {
  const [kind, first, repo, date, ...words] = line.trim().split(/\s+/);
  if (kind === "owner") rules.owner = first.toLowerCase();
  if (kind === "temporary" && first === "branch" && repo) rules.temporary.push(repo);
  if (kind === "hold" && first === "push") rules.holds.set(repo.toLowerCase(), `${date}, "${words.join(" ")}"`);
}
if (!rules.owner) throw new Error("publish-rules.txt names no owner");

// What 대협 can agree to. One command is one question, whatever it does on the way.
const asks = [];

// Without a question nothing lifts the refusal.
function refuse(why, question, target, { orderCounts = false, isHidden = false } = {}) {
  if (!question) block(why);
  asks.push({ why, question, target, orderCounts, isHidden });
}

// What only running tells: an expansion other than $HOME, and the words that xargs adds. The
// usual way to pass a long text, `$(cat <<'EOF' ...)`, shows all of it.
const OPEN = /`|\$(?!HOME\b|\{HOME\})|[<>]\(|\bxargs\b/, WHOLE_TEXT = /\$\(cat <<-?(['"])(\w+)\1\n[^]*?\n\t*\2\n\s*\)/g;

function block(text) {
  console.error(`[publish-guard] Blocked: ${text}`);
  process.exit(2);
}

function decide() {
  const all = (key) => [...new Set(asks.map((one) => one[key]))];
  const why = all("why").join(" Also, "), question = all("question").join(" "), target = all("target").join(", ");
  const orderCounts = asks.every((one) => one.orderCounts);
  const record = recordOf(why, target), refused = refusedAt(record, WEEK);
  // Typed words name no command, so they answer only a refusal of the last day.
  const recordForWords = `${record}.words`, refusedForWords = Math.max(refused, refusedAt(recordForWords, DAY));
  // A card asks only for what it shows.
  const isHidden = asks.some((one) => one.isHidden) || OPEN.test(command.replace(WHOLE_TEXT, ""));
  const press = isHidden ? undefined : lastPress(target, refused);
  if (press?.name === "approve" && spend(record, refused)) return;

  const answer = (quote ?? quoted ?? "").trim();
  // The answer has to be newer than the refusal. Where orderCounts, a line long enough to
  // say what it is about may also be the order that led to the command. A no on the card
  // takes back what was typed before it.
  const mustBeNewer = !orderCounts || answer.length < 8;
  const since = Math.max(mustBeNewer ? refusedForWords : Date.now() - DAY, press?.at ?? 0);
  if (answer && (typed(since).includes(answer) || (orderCounts && wroteOnDiscord(since).includes(answer)))
    // The same text run again later may destroy something else, so it is asked again.
    && (orderCounts || spend(record, refused))) return;

  const isFirst = refusedAt(record, WEEK) === Infinity;
  if (isFirst) remember(record, command);
  if (isFirst || refusedAt(recordForWords, DAY) === Infinity) remember(recordForWords, "");
  const no = (prefix ? ` 대협 has not written the line "${answer}" ${mustBeNewer ? "since this was refused" : "in the last day"}${press ? ", or took it back with a no on the card" : ""}.` : "")
    + (isUnread ? " Discord could not be read just now: if 대협 has answered there, run the same again." : "");
  const word = (text) => `'${text.replaceAll("'", "'\\''")}'`;
  const card = isHidden ? " A card would not show all that this does. To ask on Discord, run it on its own and written out: no script, variable or $( ), the branch of a push and the number of a pull request."
    : folder ? ` On Discord: meolli approve user@discord --target ${word(target)} --folder ${word(folder)} --note '<what is lost, in Korean>' < ${word(record)} After the press, run the same command again, unchanged (one run per press).` : "";
  block(`${why}${no} Do not work around this. Ask 대협 where they are.${card}`
    + ` In the terminal${orderCounts ? ", or typed on Discord" : ""}: ask in plain text, since a picked option is not recorded, and show the whole command: "${question}"`
    + ` After a yes, run it in the same folder behind the answer: PUBLISH_OK='<one whole line of it, unchanged>'; <command>${orderCounts ? "" : " (one run per answer)"}`);
}

// ── What 대협 answered ────────────────────────────────────────────────────────

// The file that holds a refused command. Its age says when it was refused for this reason.
function recordOf(...reason) {
  const records = join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"), "publish-guard");
  return join(records, createHash("sha256").update(JSON.stringify([command, folder, ...reason])).digest("hex"));
}

// When it was first refused within the time that counts, or Infinity, so that no answer can be
// newer. Trying again does not renew it, or an answer on its way would be lost.
function refusedAt(record, counts) {
  const time = statSync(record, { throwIfNoEntry: false })?.mtimeMs;
  return time > Date.now() - counts ? time : Infinity;
}

// Commands can hold what is private, so only this user may read them, and each new record
// clears those that no longer count.
function remember(record, text) {
  const records = dirname(record);
  // Without the record the refusal stands and no newer answer can be recognized.
  try {
    mkdirSync(records, { recursive: true });
    for (const name of readdirSync(records)) if (refusedAt(join(records, name), WEEK) === Infinity) rmSync(join(records, name), { force: true });
    writeFileSync(record, text, { mode: 0o600 });
  } catch {}
}

// Spends the answer to the refusal of that time. Of several runs at the same moment only one
// can take the record away, and a run that takes a newer one by mistake puts it back.
function spend(record, refused) {
  const mine = `${record}.${process.pid}`;
  try {
    renameSync(record, mine);
    const isIt = refusedAt(mine, WEEK) === refused;
    if (isIt) rmSync(mine); else renameSync(mine, record);
    return isIt;
  } catch { return false; }
}

function rowsOf(read) {
  let lines = [];
  try { lines = read().split("\n"); } catch {}
  return lines.flatMap((line) => { try { return JSON.parse(line) ?? []; } catch { return []; } });
}

let discord, isUnread = false;
// What 대협 did on Discord. In pager, "human" alone also marks what an agent wrote in a turn a
// person started. meolli writes the second line, and only for the Discord account of 대협.
// Both tools give this hook 5 seconds, and only its exit code 2 refuses, so a slow pager is
// given up.
function fromDiscord(since) {
  discord ??= rowsOf(() => {
    try {
      return execFileSync("pager", ["export"], { encoding: "utf8", maxBuffer: 1e9, timeout: 1500, killSignal: "SIGKILL", stdio: ["ignore", "pipe", "ignore"] });
    } catch (error) {
      isUnread = error.code !== "ENOENT";
      return "";
    }
  }).filter((row) => row.origin === "human" && row.src_peer === "discord" && /^meolli (message|action) .*\nmeolli (user|room): your user /.test(row.body));
  return discord.filter((row) => Date.parse(row.created_at) > since);
}

// The last press of 대협, as { name, at }, on a card of `meolli approve` that this session sent
// and that shows this very command, target and folder. Mail can be late, so the press itself
// has to be newer than the refusal, too.
function lastPress(target, since) {
  if (since === Infinity || !input.session_id || !folder) return;
  const shown = JSON.stringify([command, target, folder]);
  const mail = fromDiscord(since).filter((row) => row.recipient_session === input.session_id && row.body.startsWith("meolli action "));
  return mail.flatMap((row) => {
    const [event] = rowsOf(() => /^<a2ui-event>\n(.*)\n<\/a2ui-event>/m.exec(row.body)[1]);
    const card = event?.action?.context, at = Date.parse(event?.action?.timestamp);
    return at > since && JSON.stringify([card?.command, card?.target, card?.folder]) === shown ? [{ name: event.action.name, at }] : [];
  }).sort((a, b) => a.at - b.at).at(-1);
}

const linesOf = (texts) => texts.flatMap((text) => String(text ?? "").split("\n").map((line) => line.trim()));

// The lines 대협 typed into either tool.
function typed(since) {
  const history = (tool) => rowsOf(() => readFileSync(join(homedir(), tool, "history.jsonl"), "utf8"));
  return linesOf([
    ...history(".claude").filter((row) => row.timestamp > since).map((row) => row.display),
    ...history(".codex").filter((row) => row.ts * 1000 > since).map((row) => row.text),
  ]);
}

// The lines 대협 wrote on Discord or sent with a button there. They do not say which command
// they answer, so they count only for what an order can cover. The data model behind a press
// can hold what other people entered.
function wroteOnDiscord(since) {
  return linesOf(fromDiscord(since).flatMap((row) => row.body.replace(/\n<a2ui-data-model>[^]*/, "").match(/(?<=^> ).+|(?<="(?:choice|text)":")[^"]*/gm) ?? []));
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

function judge(action, targets, destroys, advice, isHidden) {
  if (!targets.length || targets.includes(undefined)) refuse(`it is not clear which repository \`${action}\` writes to. ${advice}`);
  const published = targets.filter(Boolean), names = published.join(", ");
  const foreign = published.some((target) => target.split("/")[0].toLowerCase() !== rules.owner);
  if (published.length && destroys) refuse(`\`${action}\` ${destroys} on ${names}, which cannot be undone.`, `되돌릴 수 없는 명령인데 실행해도 될까요? ${action} (${names}${foreign ? ", 대협의 저장소가 아님" : ""})`, names, { isHidden });
  else if (foreign) refuse(`\`${action}\` writes to ${names}, which 대협 does not own.`, `대협의 저장소가 아닌 곳에 쓰는 명령인데 실행해도 될까요? ${action} (${names})`, names, { orderCounts: true, isHidden });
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
  // Such a push takes what is checked out or set up when it runs.
  const namesNone = words.length ? words.some((ref) => /^\+?(HEAD|@|:)?$/.test(ref)) : !has(/^--(mirror|all|branches|tags)$/);
  judge("git push", pushTargets(remote, { ...s, cwd }), !onlyTemporary && (forces ? "overwrites history" : deletes && "deletes a branch or tag"),
    "Run the push as its own command and write the place out: `git -C <absolute path> push <remote> <branch>`.", namesNone);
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
    return judge(`gh api -X ${method}`, !path ? [undefined] : /^[{:]/.test(path) ? here() : named(path), destroys, advice, /\{branch\}|:branch\b/.test(words.join(" ")));
  }
  const action = known(verb) ? `gh ${group} ${verb}` : `gh ${group}`;
  // These act on the account or change who sees a repository.
  if (!GH_ON_REPOSITORY.test(group) || (group === "repo" && (seen.has("--visibility") || !/^(edit|sync|delete)$/.test(verb))))
    return refuse(`대협 has not agreed to \`${action}\` in advance.`, `미리 허락하신 일이 아닌데 실행해도 될까요? ${action}`, `GitHub (${rules.owner})`);
  // An address of an issue or pull request wins over -R.
  const linked = words.slice(2).flatMap((word) => /^https:\/\/github\.com\/([^/]+\/[^/]+)\/./.exec(word)?.[1] ?? []);
  const targets = repo !== undefined ? named(repo) : group === "repo" && object ? named(object) : linked.length ? [] : here();
  // Without its number it is the one of the branch that is checked out when it runs.
  const namesNone = group === "pr" && verb !== "create" && !words.slice(2).some((word) => /^(#?\d+$|https:)/.test(word));
  const deletesBranch = group === "pr" && (seen.has("-d") || seen.has("--delete-branch"));
  judge(action, [...targets, ...linked], /^delete/.test(verb) ? "deletes something" : deletesBranch && "deletes a branch", advice, namesNone);
}

const REGISTRY = { npm: "publish", pnpm: "publish", yarn: "publish", bun: "publish", cargo: "publish", gem: "push", docker: "push", podman: "push", twine: "upload" };

// Codex gives the folder of this very command, but for one that runs on another
// machine it gives the folder here.
eachCommand(command, folder, (name, args, s) => {
  const before = asks.length;
  if (name === "git") runGit(args, s);
  else if (name === "gh") runGh(args, s);
  else if (REGISTRY[name] && args.find((arg) => !/^-/.test(arg)) === REGISTRY[name] && !args.includes("--dry-run"))
    refuse(`대협 has not agreed to \`${name} ${REGISTRY[name]}\` in advance.`, `패키지를 공개하는 명령인데 실행해도 될까요? ${name} ${REGISTRY[name]}`, name);
  if (s.inScript) for (const one of asks.slice(before)) one.isHidden = true;
});
if (asks.length) decide();
console.log("ok");
