import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const lib = dirname(fileURLToPath(import.meta.url));
// The name holds no word that publish-guard.sh looks for.
const root = realpathSync(mkdtempSync(join(tmpdir(), "guarded-")));
after(() => rmSync(root, { recursive: true, force: true }));

// No command below runs. The remotes are addresses in the configuration of empty
// repositories, and git is only asked what they are.
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
for (const key of execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n")) delete env[key];
delete env.GH_REPO;
for (const [name, remotes] of Object.entries({
  mine: { origin: "https://github.com/Owner/mine.git" },
  ssh: { origin: "git@github.com:owner/tool.git" },
  held: { origin: "ssh://git@github.com/owner/held" },
  fork: { origin: "https://github.com/upstream/engine", fork: "git@github.com:owner/engine.git" },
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
}
mkdirSync(join(root, "bare.git"));
mkdirSync(join(root, "guard"));
for (const file of ["publish-guard.sh", "publish-guard.mjs", "shell-commands.mjs"]) copyFileSync(join(lib, file), join(root, "guard", file));
writeFileSync(join(root, "guard", "publish-rules.txt"), "# fixture\nowner Owner\nhold push owner/held 2026-01-02 나중에 하자\n");
for (const [file, text] of Object.entries({
  "release/publish.sh": '#!/bin/bash\nremote="${FORK_REMOTE:-origin}"\nurl="$(git remote get-url --push "$remote")"\ngit push --atomic "$remote" "refs/heads/$b" "refs/tags/$v"\ngh repo edit "$(echo "$url")" --default-branch "$b"\n',
  "fork/publish.sh": 'git push "$1" HEAD\n',
  "mine/force.sh": "git push --force origin main\n",
  "mine/check.sh": "echo 'git push --force'\n",
})) writeFileSync(join(root, file), text);

const guard = (command, cwd = "mine", rules = "guard") => new Promise((done) => {
  const child = spawn("bash", [join(root, rules, "publish-guard.sh")], { cwd: root, env });
  let stderr = "";
  child.stderr.on("data", (data) => { stderr += data; });
  child.on("close", (status) => done({ status, stderr }));
  child.stdin.end(JSON.stringify({ cwd: join(root, cwd), tool_name: "Bash", tool_input: { command } }));
});

const PASSES = {
  "to a repository of the owner": [
    "git push", "git push -q -u origin main v0.2.5 2>&1 | tail -3", "git push origin HEAD:refs/heads/agent/ci", "git push https://github.com/owner/new main",
    ["git push origin main", "ssh"], ["git push fork fix", "fork"], [`cd ${root}/fork && git push -u fork fix`, "mine"], [`git -C ${root}/ssh push -q origin main`, "fork"],
    [`W=${root}/mine; cd $W && git push origin main`, "fork"], [`cd ../mine\ngit push`, "fork"], [`(cd ../fork; ls); git push`, "mine"],
    ["gh release create v1 -R owner/engine --verify-tag --title 'v1 (a & b)' --notes-file /tmp/n.md x.tar.gz", "fork"],
    ['R=owner/release; V=v1; url=$(gh issue comment 9 --repo $R --body-file /tmp/c.md); echo "$url"', "release"],
    ["gh issue comment 7 -R owner/release --body-file $C && gh issue close 7 -R owner/release --reason completed", "release"],
    "gh pr merge 3 --squash", "gh issue comment 3 --body \"$(cat /tmp/x.md)\"", "gh repo edit owner/mine --default-branch main", "gh workflow run ci.yml",
    "gh api repos/owner/mine/issues/3/comments -F body=@/tmp/c.md -q .html_url", "gh api -X PATCH repos/{owner}/{repo}/issues/3 -f state=closed", "GH_REPO=owner/x gh issue close 3",
  ],
  "to a place on this machine": [["git push origin main", "local"], ["git push --force origin main", "local"], "B=$(mktemp -d)/b.git; git push $B HEAD:refs/heads/x", "git push ../bare.git main", "git push -f file:///tmp/x.git"],
  "from a script to a repository of the owner": [["./publish.sh --yes 2>&1 | tail -20", "release"], ["bash publish.sh", "release"], [`${root}/release/publish.sh`, "release"]],
  "nothing": [
    "git push --dry-run origin main", ["git push -n", "fork"], "git status", "rg -n 'git push --force' src", 'git commit -m "docs: say when to git push --force origin main"',
    "git commit -F - <<'E'\nfix: x\n\ngit push --force upstream main\nE", "cat > a.sh <<'E'\ngit push -f origin main\nE\nls", "echo 'gh release delete v1'; # git push -f", "./check.sh",
    ["gh pr view 3 --json title; gh run watch 5 && gh api repos/upstream/engine/pulls --jq '.[]'", "fork"], ["gh api graphql -f query='{ viewer { login } }'", "fork"],
    ["gh api -X GET search/issues -f q='repo:a/b x'", "fork"], "gh auth refresh -s workflow", "gh repo clone upstream/engine", "npm run publish:docs", "npm publish --dry-run", "git log --grep=push",
    "git commit -m \"$(cat <<'EOF'\nfix: don't run `git push --force`\nEOF\n)\"", "echo $((1 << 2)) \"a # git push -f\"", "printf '%s' \"\\\"; git push --force\"",
  ],
};
const REFUSES = {
  "to a repository of someone else": [/upstream\/engine.*대협/, [
    ["git push", "fork"], ["git push origin fix", "fork"], "git push https://github.com/upstream/engine main", "git push git@github.com:upstream/engine.git main", [`cd ${root}/fork\ngit push`, "mine"],
    ["FORK_REMOTE=https://github.com/upstream/engine ./publish.sh", "release"], ["./publish.sh fork", "fork"], ["gh pr create --fill", "fork"], ["gh issue comment 1 -b hi", "release"],
    "gh issue comment 1 -R upstream/engine -b hi", "gh issue close 1 --repo=https://github.com/upstream/engine", "gh pr comment https://github.com/upstream/engine/pull/4 -b hi",
    "gh api repos/upstream/engine/issues -f title=x", "if true; then\n  gh pr review 3 -R upstream/engine --approve\nfi",
  ]],
  "to another host": [/not GitHub/, [["git push", "other"], ["git push", "alias"]]],
  "to somewhere unclear": [/not clear/, [
    "git push $REMOTE main", "for r in a b; do git -C $r push; done", "git remote set-url origin https://github.com/upstream/engine && git push origin main", "cd $(some-tool) && git push", "git push nowhere main",
    "gh issue comment 3 -R $REPO -b hi", "gh api graphql -f query='mutation { x }'", "gh api -X POST user/repos -f name=x", "ls | xargs git push",
  ]],
  "what cannot be undone": [/cannot be undone.*대협/, [
    "git push -f", "git push -uf origin main", "git push --force-with-lease origin main", "git push origin +main", "git push --mirror", "git push origin --delete agent/ci", "git push -q origin :refs/tags/v1", "git push -d origin x",
    "bash -c 'git push --force'", "sh <<'E'\ngit push --force\nE", 'eval "git push --force"', "echo ok\ngit push --force", "echo $(git push --force)", "timeout 60 git push --force", "./force.sh", "FOO=1 git push --force &",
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
