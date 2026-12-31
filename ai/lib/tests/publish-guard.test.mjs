import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test, { after } from "node:test";

const lib = dirname(import.meta.dirname);
// The name holds no word that publish-guard.sh looks for.
const root = realpathSync(mkdtempSync(join(tmpdir(), "guarded-")));
after(() => rmSync(root, { recursive: true, force: true }));

// No command below runs. The remotes are addresses in the configuration of empty
// repositories, and git is only asked what they are.
const home = join(root, "home");
const env = { ...process.env, HOME: home, USERPROFILE: home, PATH: join(root, "bin") + delimiter + process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
// These win over HOME, and would lead back to the real home.
for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) delete env[key];
for (const key of execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n")) delete env[key];
delete env.GH_REPO;
for (const [name, remotes] of Object.entries({
  mine: { origin: "https://github.com/Owner/mine.git" },
  ssh: { origin: "git@github.com:owner/tool.git" },
  held: { origin: "ssh://git@github.com/owner/held" },
  fork: { origin: "https://github.com/upstream/engine", fork: "git@github.com:owner/engine.git" },
  partial: { origin: "https://github.com/upstream/engine", fork: "git@github.com:owner/engine.git" },
  release: { origin: "git@github.com:owner/release.git", upstream: "https://github.com/upstream/engine" },
  local: { origin: join(root, "bare.git") },
  other: { origin: "https://gitlab.com/owner/thing.git" },
  alias: { origin: "git@owner:owner/thing.git" },
})) {
  const git = (...args) => execFileSync("git", ["-C", join(root, name), ...args], { env });
  mkdirSync(join(root, name));
  git("init", "-q", "-b", "main");
  for (const [remote, url] of Object.entries(remotes)) git("remote", "add", remote, url);
  if (name === "release") git("remote", "set-url", "--push", "upstream", "DISABLED");
  if (name === "partial") {
    git("config", "remote.origin.promisor", "true");
    git("config", "remote.origin.partialclonefilter", "blob:none");
    assert.match(String(git("remote", "-v")), /\(fetch\) \[blob:none\]$/m);
  }
  if (name === "mine") git("tag", "agent/v1", String(git("hash-object", "-w", "--stdin")).trim());
}
mkdirSync(join(root, "bare.git"));
mkdirSync(join(root, "guard"));
for (const file of ["publish-guard.sh", "publish-guard.mjs", "shell-commands.mjs"]) copyFileSync(join(lib, file), join(root, "guard", file));
writeFileSync(join(root, "guard", "publish-rules.txt"), "# fixture\nowner Owner\ntemporary branch agent/\nhold push owner/held 2026-01-02 나중에 하자\n");
for (const [file, text] of Object.entries({
  "release/publish.sh": '#!/bin/bash\nremote="${FORK_REMOTE:-origin}"\nurl="$(git remote get-url --push "$remote")"\ngit push --atomic "$remote" "refs/heads/$b" "refs/tags/$v"\ngh repo edit "$(echo "$url")" --default-branch "$b"\n',
  "fork/publish.sh": 'git push "$1" HEAD\n',
  "mine/force.sh": "git push --force origin main\n",
  "mine/check.sh": "echo 'git push --force'\n",
})) writeFileSync(join(root, file), text);

const guard = (command, cwd = "mine", rules = "guard", more = {}) => new Promise((done) => {
  const child = spawn("bash", [join(root, rules, "publish-guard.sh")], { cwd: root, env });
  let stderr = "";
  child.stderr.on("data", (data) => { stderr += data; });
  child.on("close", (status) => done({ status, stderr }));
  child.stdin.end(JSON.stringify({ cwd: join(root, cwd), tool_name: "Bash", tool_input: { command }, ...more }));
});

// Bash drops the backslashes of an unquoted Windows path.
const typed = root.replaceAll("\\", "/");
const PASSES = {
  "to a repository of the owner": [
    "git push", "git push -q -u origin main v0.2.5 2>&1 | tail -3", "git push origin HEAD:refs/heads/agent/ci", "git push https://github.com/owner/new main",
    ["git push origin main", "ssh"], ["git push fork fix", "fork"], [`cd ${typed}/fork && git push -u fork fix`, "mine"], [`git -C ${typed}/ssh push -q origin main`, "fork"],
    [`W=${typed}/mine; cd $W && git push origin main`, "fork"], [`cd ../mine\ngit push`, "fork"], [`(cd ../fork; ls); git push`, "mine"],
    ["gh release create v1 -R owner/engine --verify-tag --title 'v1 (a & b)' --notes-file /tmp/n.md x.tar.gz", "fork"],
    ['R=owner/release; V=v1; url=$(gh issue comment 9 --repo $R --body-file /tmp/c.md); echo "$url"', "release"],
    ["gh issue comment 7 -R owner/release --body-file $C && gh issue close 7 -R owner/release --reason completed", "release"],
    "gh pr merge 3 --squash", "gh issue comment 3 --body \"$(cat /tmp/x.md)\"", "gh repo edit owner/mine --default-branch main", "gh workflow run ci.yml",
    "gh api repos/owner/mine/issues/3/comments -F body=@/tmp/c.md -q .html_url", "gh api -X PATCH repos/{owner}/{repo}/issues/3 -f state=closed", "GH_REPO=owner/x gh issue close 3",
  ],
  "to a place on this machine": [["git push origin main", "local"], ["git push --force origin main", "local"], "B=$(mktemp -d)/b.git; git push $B HEAD:refs/heads/x", "git push ../bare.git main", "git push -f file:///tmp/x.git"],
  "over or in place of a temporary branch": [
    "git push -f origin agent/ci", "git push -q -f origin HEAD:refs/heads/agent/ci", "git push --force-with-lease=agent/ci:ea751bb origin +HEAD:agent/ci",
    "git push origin --delete agent/ci agent/ci-2", "git push origin :agent/ci :refs/heads/agent/ci-2",
  ],
  "from a script to a repository of the owner": [["./publish.sh --yes 2>&1 | tail -20", "release"], ["bash publish.sh", "release"], [`${typed}/release/publish.sh`, "release"]],
  "nothing": [
    "git push --dry-run origin main", ["git push -n", "fork"], "git status", "rg -n 'git push --force' src", 'git commit -m "docs: say when to git push --force origin main"',
    "git commit -F - <<'E'\nfix: x\n\ngit push --force upstream main\nE", "cat > a.sh <<'E'\ngit push -f origin main\nE\nls", "echo 'gh release delete v1'; # git push -f", "./check.sh",
    ["gh pr view 3 --json title; gh run watch 5 && gh api repos/upstream/engine/pulls --jq '.[]'", "fork"], ["gh api graphql -f query='{ viewer { login } }'", "fork"],
    ["gh api -X GET search/issues -f q='repo:a/b x'", "fork"], "gh auth refresh -s workflow", "gh repo clone upstream/engine", "npm run publish:docs", "npm publish --dry-run", "git log --grep=push",
    "git commit -m \"$(cat <<'EOF'\nfix: don't run `git push --force`\nEOF\n)\"", "echo $((1 << 2)) \"a # git push -f\"", "command -v gh go git", "if command -v gh >/dev/null; then git status; fi", "command -pV gh release delete v1", "printf '%s' \"\\\"; git push --force\"",
  ],
};
const REFUSES = {
  "to a repository of someone else": [/upstream\/engine.*대협/, [
    ["git push", "fork"], ["git push origin fix", "fork"], "git push https://github.com/upstream/engine main", "git push git@github.com:upstream/engine.git main", [`cd ${typed}/fork\ngit push`, "mine"],
    ["FORK_REMOTE=https://github.com/upstream/engine ./publish.sh", "release"], ["./publish.sh fork", "fork"], ["gh pr create --fill", "fork"], ["gh pr create --fill", "partial"], ["gh issue comment 3 -b hi", "partial"],
    ["git push -f origin agent/ci", "fork"], ["gh issue comment 1 -b hi", "release"],
    "gh issue comment 1 -R upstream/engine -b hi", "gh issue close 1 --repo=https://github.com/upstream/engine", "gh pr comment https://github.com/upstream/engine/pull/4 -b hi",
    "gh api repos/upstream/engine/issues -f title=x", "if true; then\n  gh pr review 3 -R upstream/engine --approve\nfi",
  ]],
  "to another host": [/not GitHub/, [["git push", "other"], ["git push", "alias"]]],
  "to somewhere unclear": [/not clear/, [
    "git push $REMOTE main", "for r in a b; do git -C $r push; done", "git remote set-url origin https://github.com/upstream/engine && git push origin main", "cd $(some-tool) && git push", "git push nowhere main",
    "gh issue comment 3 -R $REPO -b hi", "gh api graphql -f query='mutation { x }'", "gh api -X POST user/repos -f name=x", "ls | xargs git push",
  ]],
  "what cannot be undone": [/cannot be undone.*대협/, [
    "git push -f", "git push -uf origin main", "git push --force-with-lease origin main", "git push origin +main", "git push --mirror", "git push origin --delete ci", "git push -q origin :refs/tags/v1",
    "git push -f origin agent/ci:main", "git push -f origin agent/ci main", "git push -f origin", "git push origin :refs/tags/agent/v0", "git push origin --delete agent/v1", "git push -f --tags origin agent/ci",
    "git push --mirror origin agent/ci", 'git push origin --delete "$b"', "git push -d origin x",
    "bash -c 'git push --force'", "sh <<'E'\ngit push --force\nE", 'eval "git push --force"', "echo ok\ngit push --force", "echo $(git push --force)", "timeout 60 git push --force", "command git push --force", "command -p git push --force", "command -v git && git push --force", "command -v $(git push --force)", "env -u command -v git push --force", "./force.sh", "FOO=1 git push --force &",
    "git commit -m \"$(cat <<'EOF'\nfix: don't stop at (one\nEOF\n)\" && git push --force", "git commit -qm x -m \"it's (done\"; git push --force", "cat <<E > a.md\nit's\nE\ngit push --force",
    "case $x in\n  a) git push --force ;;\nesac", "if ! git diff --quiet; then git push --force 2>/dev/null; fi", "ls 2>&1 >/dev/null; git push --force", "diff <(git show a:b) <(cat b) || git push --force",
    "gh release delete v1 -y", "gh repo delete owner/mine --yes", "gh pr merge 3 --squash --delete-branch", "gh api -X DELETE repos/owner/mine/git/refs/heads/x", "gh api --method=PATCH repos/owner/mine/git/refs/heads/x -F force=true -f sha=1",
  ]],
  "to a repository on hold": [/on hold.*2026-01-02, "나중에 하자"/, [["git push", "held"], ["git push origin HEAD:refs/heads/x", "held"], "git push https://github.com/owner/HELD.git main"]],
  "what was never agreed to": [/not agreed to .* in advance.*대협/, ["gh repo create x --public", "gh repo edit owner/mine --visibility public", "gh gist create a.txt", "npm publish", "cargo publish -p x", "docker push owner/x"]],
};

for (const [what, commands] of Object.entries(PASSES)) test(`lets through a command that publishes ${what}`, async () => {
  const results = await Promise.all(commands.map(async (one) => [one, await guard(...[one].flat())]));
  assert.deepEqual(results.filter(([, { status }]) => status !== 0).map(([one, { stderr }]) => [one, stderr]), []);
});

for (const [what, [reason, commands]] of Object.entries(REFUSES)) test(`refuses to publish ${what}`, async () => {
  const results = await Promise.all(commands.map(async (one) => [one, await guard(...[one].flat())]));
  assert.deepEqual(results.filter(([, { status, stderr }]) => status !== 2 || !reason.test(stderr)).map(([one, { status, stderr }]) => [one, status, stderr]), []);
});

test("a hold does not stop other work on the repository", async () => {
  assert.equal((await guard("gh issue comment 3 -b hi && git commit -m x", "held")).status, 0);
});

test("a command of Codex that runs on another machine has no known folder", async () => {
  const { status, stderr } = await guard("git push", "mine", "guard", { tool_target_is_remote: true });
  assert.equal(status, 2);
  assert.match(stderr, /not clear/);
});

// What 대협 wrote, as each tool records it, some seconds from now.
const claude = (display, seconds) => ({ display, timestamp: Date.now() + seconds * 1000 });
const codex = (text, seconds) => ({ text, ts: Math.round(Date.now() / 1000) + seconds });
const pager = (body, seconds, more) => ({ origin: "human", src_peer: "discord", created_at: new Date(Date.now() + seconds * 1000).toISOString(), body, ...more });
const button = (context) => `meolli action "ok" on surface s from x (Discord); read in full\n<a2ui-event>\n${JSON.stringify({ action: { context } })}\n</a2ui-event>`;
function wrote({ claude = [], codex = [], pager = [] }) {
  const lines = (rows) => rows.map((row) => `${JSON.stringify(row)}\n`).join("");
  for (const folder of [".claude", ".codex", "../bin"]) mkdirSync(join(home, folder), { recursive: true });
  writeFileSync(join(home, ".claude/history.jsonl"), lines(claude));
  writeFileSync(join(home, ".codex/history.jsonl"), lines(codex));
  writeFileSync(join(home, "mail.jsonl"), lines(pager));
  writeFileSync(join(root, "bin/pager"), '#!/bin/sh\n[ "$1" = export ] && cat "$HOME/mail.jsonl"\n', { mode: 0o755 });
}

test("a refused command goes through behind the answer of 대협", async () => {
  const command = "gh issue comment 3 -R upstream/engine -b hi";
  const status = async (text, ...rest) => (await guard(text, ...rest)).status;
  wrote({ claude: [claude("ㅇㅇ", -60)] });
  const { stderr } = await guard(command);
  assert.match(stderr, /Ask 대협 .*PUBLISH_OK=/);
  assert.equal(await status(`PUBLISH_OK='ㅇㅇ'; ${command}`), 2, "a short answer from before the refusal");

  wrote({ claude: [claude("좋아\nㅇㅇ", 60)] });
  for (const start of ["PUBLISH_OK='ㅇㅇ'; ", 'PUBLISH_OK="ㅇㅇ" ', "PUBLISH_OK='ㅇㅇ'\n"]) assert.equal(await status(start + command), 0, start);
  for (const start of ["PUBLISH_OK=''; ", "PUBLISH_OK=' '; ", "PUBLISH_OK='ㅇ'; ", "PUBLISH_OK='아니'; ", ""]) assert.equal(await status(start + command), 2, start);
  assert.equal(await status(`PUBLISH_OK='ㅇㅇ'; ${command}`, "ssh"), 2, "the same command elsewhere was not refused yet");
  assert.equal(await status(`PUBLISH_OK='ㅇㅇ'; ${command} && npm publish`), 2, "another command was not refused yet");

  wrote({ codex: [codex("ㅇㅇ", 60)] });
  assert.equal(await status(`PUBLISH_OK='ㅇㅇ'; ${command}`), 0, "typed into Codex");

  const folder = join(home, ".local/state/publish-guard"), old = Date.now() / 1000 - 90000;
  for (const file of readdirSync(folder)) utimesSync(join(folder, file), old, old);
  wrote({ claude: [claude("ㅇㅇ", -60)] });
  assert.equal(await status(`PUBLISH_OK='ㅇㅇ'; ${command}`), 2, "a refusal counts for a day");
});

test("a longer answer may be the order that came before the command", async () => {
  const text = "PUBLISH_OK='거기 3번에 답을 달아줘'; gh issue comment 3 -R upstream/engine -b hi";
  wrote({ claude: [claude("거기 3번에 답을 달아줘", -3600)] });
  assert.equal((await guard(text)).status, 0);
  wrote({ claude: [claude("거기 3번에 답을 달아줘", -90000)] });
  assert.equal((await guard(text)).status, 2);
});

test("what cannot be taken back takes only an answer newer than the refusal", async () => {
  for (const command of ["gh release delete v1 -y", "npm publish", "gh repo edit owner/mine --visibility public"]) {
    const text = `PUBLISH_OK='그건 그렇게 해줘'; ${command}`;
    wrote({ claude: [claude("그건 그렇게 해줘", -3600)] });
    const { status, stderr } = await guard(text);
    assert.equal(status, 2, command);
    assert.match(stderr, /since this was refused/, command);
    wrote({ claude: [claude("그건 그렇게 해줘", 60)] });
    assert.equal((await guard(text)).status, 0, command);
    assert.equal((await guard(text)).status, 2, `${command} a second time`);
  }
});

test("an answer does not lift a hold or make a place clear", async () => {
  wrote({ claude: [claude("전부 푸시해도 된다", 60)] });
  assert.match((await guard("PUBLISH_OK='전부 푸시해도 된다'; git push", "held")).stderr, /on hold/);
  assert.match((await guard("PUBLISH_OK='전부 푸시해도 된다'; git push $REMOTE main")).stderr, /not clear/);
});

// Node starts no shell script by its bare name on Windows.
test("an answer on Discord counts and one an agent wrote does not", { skip: process.platform === "win32" }, async () => {
  const text = "PUBLISH_OK='거기 3번에 답을 달아줘'; gh issue comment 3 -R upstream/engine -b hello", message = "meolli message from x (Discord) in #c; read in full\n> 어\n> 거기 3번에 답을 달아줘";
  const status = async (mail) => { wrote({ pager: [mail] }); return (await guard(text)).status; };
  assert.equal(await status(pager(message, -60)), 0);
  assert.equal(await status(pager(button({ choice: "comment", text: "거기 3번에 답을 달아줘" }), -60)), 0);
  assert.equal(await status(pager(message, -60, { src_peer: null })), 2);
  assert.equal(await status(pager("거기 3번에 답을 달아줘", -60, { src_peer: null })), 2);
  assert.equal(await status(pager("meolli error X on surface s\n> 거기 3번에 답을 달아줘", -60)), 2);
});

test("no answer on Discord counts for what cannot be taken back", { skip: process.platform === "win32" }, async () => {
  for (const command of ["git push --force origin main", "gh release delete v1 -y", "npm publish", "gh repo edit owner/mine --visibility public"]) {
    wrote({});
    assert.match((await guard(command)).stderr, /in the terminal, since an answer on Discord does not count here/, command);
    const text = `PUBLISH_OK='그건 그렇게 해줘'; ${command}`;
    wrote({ pager: [pager(button({ choice: "그건 그렇게 해줘" }), 60), pager("meolli message from x (Discord) in c1@discord; read in full\n> 그건 그렇게 해줘", 60)] });
    assert.equal((await guard(text)).status, 2, command);
    wrote({ claude: [claude("그건 그렇게 해줘", 60)] });
    assert.equal((await guard(text)).status, 0, `${command} after an answer in the terminal`);
  }
});

test("the hook of Codex runs the check with the rules of this repository", () => {
  const hook = join(lib, "../../codex/hooks/publish-guard.sh");
  const input = (command) => JSON.stringify({ cwd: join(root, "mine"), tool_name: "Bash", tool_input: { command } });
  assert.equal(spawnSync("bash", [hook], { input: input("git status"), env }).status, 0);
  const { status, stderr } = spawnSync("bash", [hook], { input: input("gh issue comment 1 -R upstream/engine -b hi"), env, encoding: "utf8" });
  assert.equal(status, 2);
  assert.match(stderr, /upstream\/engine, which 대협 does not own/);
});

test("a check that cannot run refuses what may publish and nothing else", async () => {
  mkdirSync(join(root, "broken"));
  copyFileSync(join(lib, "publish-guard.sh"), join(root, "broken", "publish-guard.sh"));
  assert.equal((await guard("git status", "mine", "broken")).status, 0);
  const { status, stderr } = await guard("git push", "mine", "broken");
  assert.equal(status, 2);
  assert.match(stderr, /the check itself failed/);
});
