// assets/check.sh and assets/pre-push: banned patterns, ratchet, base and formal rows.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { BASH, PASSING_CONFIG, esc, gateRepo, out, tsv, vars, withRemote } from "./project-bootstrap-fixture.mjs";

test("gate collects every failure with its hint, selects fast checks and lists without running", (t) => {
  const g = gateRepo(t, {
    config: `tool_versions() { :; }
register_checks() {
  check alpha fast "fix alpha like this" -- false
  check beta fast "fix beta like that" -- false
  check gamma full "gamma hint" -- touch ran-full
}
`,
  });
  const fast = g.run(["--fast"]);
  assert.equal(fast.status, 1);
  for (const s of ["alpha", "fix alpha like this", "beta", "fix beta like that"]) assert.match(out(fast), esc(s));
  assert.equal(fs.existsSync(g.at("ran-full")), false);
  const list = g.run(["--list"]);
  assert.equal(list.status, 0, out(list));
  assert.deepEqual(list.stdout.trim().split("\n"), ["alpha", "beta", "gamma"]);
  assert.equal(fs.existsSync(g.at("ran-full")), false);
});

test("a check whose command is missing says so apart from a violation", (t) => {
  const g = gateRepo(t, {
    config: `tool_versions() { :; }
register_checks() {
  check lint fast "run the linter" -- no-such-command-pb-test --strict
}
`,
  });
  const r = g.run(["--fast"]);
  assert.equal(r.status, 1);
  assert.match(out(r), /-- lint: FAILED \(\d+s\); exit 127: if the output names a missing command or interpreter, install it or fix PATH/);
});

const FAIL_STATUS = `git() {
  if [ "$1" = status ]; then echo "fatal: status unavailable" >&2; return 128; fi
  command git "$@"
}`;

for (const [action, script, ...args] of [
  ["pre-push", ".githooks/pre-push"],
  ["pass lookup", "scripts/check.sh", "--passed"],
  ["pass recording", "scripts/check.sh"],
]) {
  test(`git status failure blocks ${action}`, (t) => {
    const g = gateRepo(t);
    const passes = g.at(g.git("rev-parse", "--git-path", "check-passes"));
    if (action !== "pass recording") assert.equal(g.run().status, 0);
    const before = fs.existsSync(passes) ? fs.readFileSync(passes, "utf8") : null;
    g.put("dirty.txt", "untracked\n");
    // Git Bash can put its own git ahead of a PATH shim on Windows.
    const r = spawnSync(BASH, ["-c", `
      ${FAIL_STATUS}
      export -f git
      exec "$BASH" "$@"
    `, "_", script, ...args], { cwd: g.root, env: vars(), encoding: "utf8" });
    assert.match(r.stderr, /fatal: status unavailable/);
    assert.notEqual(r.status, 0, out(r));
    assert.doesNotMatch(out(r), /already passed|: ok in/);
    assert.equal(fs.existsSync(passes) ? fs.readFileSync(passes, "utf8") : null, before);
  });
}

test("git status failure only during the pre-push pass lookup stops the push", (t) => {
  const g = gateRepo(t, { config: `${PASSING_CONFIG}
if [ "\${1:-}" = --passed ]; then
  ${FAIL_STATUS}
fi
` });
  const r = spawnSync(BASH, [".githooks/pre-push"], { cwd: g.root, env: vars(), encoding: "utf8" });
  assert.match(r.stderr, /fatal: status unavailable/);
  assert.notEqual(r.status, 0, out(r));
  assert.equal(fs.existsSync(g.at(g.git("rev-parse", "--git-path", "check-passes"))), false);
});

test("pass record needs a clean tree and is keyed by commit, base and date", (t) => {
  const g = gateRepo(t);
  g.put("a.txt", "one\n");
  g.commit("second");
  g.put("dirt.txt", "x");
  assert.equal(g.run().status, 0);
  assert.equal(g.run(["--passed"]).status, 1);
  fs.unlinkSync(g.at("dirt.txt"));
  const today = { CHECK_TODAY: "2030-01-01" };
  assert.equal(g.run([], today).status, 0);
  assert.equal(g.run(["--passed"], today).status, 0);
  assert.equal(g.run(["--passed"], { CHECK_TODAY: "2030-01-02" }).status, 1);
  assert.equal(g.run(["--passed"], { ...today, CHECK_BASE: "HEAD" }).status, 1);
  // The body differs from the commit recorded above, so the amended commit
  // cannot coincide with it even when both are made within one second.
  g.git("commit", "-q", "--amend", "-m", "second\n\nbody\n\nRatchet-Reset: x y");
  assert.equal(g.run([], today).status, 0);
  g.git("commit", "-q", "--amend", "-m", "second\n\nbody");
  assert.equal(g.run(["--passed"], today).status, 1);
});

test("an inline exception passes before its date and fails after it on the same HEAD", (t) => {
  const g = gateRepo(t, {
    files: {
      "scripts/check-data/banned-patterns.tsv": tsv(["todo", "TODO", "-", "ban", "-", "no loose ends", "finish it"]),
      "src/a.txt": "TODO check-allow(todo): waiting on upstream until=2030-01-01\n",
    },
  });
  assert.equal(g.run([], { CHECK_TODAY: "2029-12-31" }).status, 0);
  const after = { CHECK_TODAY: "2030-01-02" };
  assert.equal(g.run(["--passed"], after).status, 1);
  assert.equal(g.run([], after).status, 1);
});

test("banned patterns report path, id, reason and fix and honour allow globs", (t) => {
  const g = gateRepo(t, {
    files: {
      "scripts/check-data/banned-patterns.tsv": tsv(["effect", "useEffect\\(", "src/framework/*", "ban", "-", "needs nuance", "use the framework hook"]),
      "src/framework/deep/hook.ts": "useEffect(() => {})\n",
    },
  });
  let r = g.run();
  assert.equal(r.status, 0, out(r));
  g.put("src/app/view.ts", "x\nuseEffect(() => {})\n");
  r = g.run();
  assert.equal(r.status, 1);
  for (const s of ["src/app/view.ts:2", "effect", "needs nuance", "use the framework hook"]) assert.match(out(r), esc(s));
});

test("pattern examples catch both a missed spelling and an overbroad match on a clean tree", (t) => {
  const file = "scripts/check-data/banned-patterns.tsv";
  const row = (pattern, ...examples) => tsv(["legacy", pattern, "-", "ban", "-", "old API", "use read", ...examples]);
  const pair = ["legacy (x)", "legacy_read(x)"];
  const g = gateRepo(t, { files: { [file]: row("legacy\\(", ...pair) } });
  const missed = g.run(["--fast"]);
  assert.equal(missed.status, 1, out(missed));
  assert.match(out(missed), /banned-patterns\.tsv:2: legacy missed the rejected example/);
  g.put(file, row("legacy", ...pair));
  assert.match(out(g.run()), /legacy matched the allowed example/);
  g.put(file, row("^legacy[[:space:]]*\\(", ...pair).replaceAll("\n", "\r\n"));
  const exact = g.run();
  assert.equal(exact.status, 0, out(exact));
  g.put("src/read.txt", "legacy (x)\n");
  assert.match(out(g.run()), /src\/read.txt:1: \[legacy\] old API; fix: use read/);
});

test("aligned columns, a trailing tab and indented comments keep parsing", (t) => {
  const rows = ["\t# indented comment", "\t\t", "old\t\tOLD\\(\t-\tban\t-\tobsolete\t\tuse read\t", ""].join("\n");
  const g = gateRepo(t, { files: { "scripts/check-data/banned-patterns.tsv": rows } });
  const clean = g.run();
  assert.equal(clean.status, 0, out(clean));
  g.put("src/a.txt", "OLD(x)\n");
  assert.match(out(g.run()), /src\/a.txt:1: \[old\] obsolete; fix: use read/);
});

test("invalid example pairs cannot authorize a baseline rewrite", (t) => {
  const file = "scripts/check-data/banned-patterns.tsv";
  const g = gateRepo(t, { files: { "src/a.txt": "OLD()\n" } });
  for (const pair of [["OLD"], ["", "read"], ["OLD", ""], ["OLD", "read", "extra"], ["read", "OLD"]]) {
    g.put(file, tsv(["old", "OLD", "-", "ratchet", "-", "obsolete", "use read", ...pair]));
    const result = g.run(["--write-baselines"]);
    assert.equal(result.status, 1, out(result));
    assert.equal(fs.existsSync(g.at("scripts/check-data/ratchet/old.txt")), false);
  }
});

test("banned patterns keep a path that contains a colon whole", { skip: process.platform === "win32" && "a Windows filename cannot contain a colon" }, (t) => {
  const g = gateRepo(t, {
    files: {
      "scripts/check-data/banned-patterns.tsv": tsv(["effect", "useEffect", "keep:*", "ban", "-", "r", "f"]),
      "keep:a.ts": "useEffect\n",
      "bad:b.ts": "x\nuseEffect\n",
    },
  });
  const r = g.run();
  assert.equal(r.status, 1);
  assert.match(out(r), /bad:b\.ts:2: \[effect\]/);
  assert.doesNotMatch(out(r), /keep:a\.ts/);
});

test("allow, deadline, inline exception and ratchet are decided in that order", (t) => {
  const rows = tsv(
    ["eff", "EFF", "lib/*", "ban", "-", "r", "f"],
    ["old", "OLD", "-", "ratchet", "2020-01-01", "r", "f"],
    ["leg", "LEG", "-", "ratchet", "-", "r", "f"],
  );
  const g = gateRepo(t, { files: { "scripts/check-data/banned-patterns.tsv": rows } });
  // An expired inline exception inside an allow path only warns.
  g.put("lib/a.txt", "EFF check-allow(eff): stale until=2000-01-01\n");
  let r = g.run(["--fast"]);
  assert.equal(r.status, 0, out(r));
  assert.match(out(r), /redundant check-allow/);
  // Past the deadline, a valid inline exception does not help.
  g.put("src/b.txt", "OLD check-allow(old): later until=2099-01-01\n");
  assert.equal(g.run(["--fast"]).status, 1);
  fs.unlinkSync(g.at("src/b.txt"));
  // A baselined violation that gains an inline exception needs the baseline lowered.
  g.put("src/c.txt", "LEG one\n");
  assert.equal(g.run(["--write-baselines"]).status, 0);
  g.commit("baseline");
  g.put("src/c.txt", "LEG one check-allow(leg): migrating until=2099-01-01\n");
  r = g.run(["--fast"]);
  assert.equal(r.status, 1);
  assert.match(out(r), /lower the baseline/);
  assert.equal(g.run(["--write-baselines"]).status, 0);
  r = g.run(["--fast"]);
  assert.equal(r.status, 0, out(r));
  // A reasonless or expired inline exception fails.
  g.put("src/d.txt", "LEG two check-allow(leg): until=2099-01-01\n");
  assert.equal(g.run(["--fast"]).status, 1);
  g.put("src/d.txt", "LEG two check-allow(leg): gone until=2000-01-01\n");
  assert.equal(g.run(["--fast"]).status, 1);
});

function ratchetRepo(t) {
  const g = gateRepo(t, {
    files: {
      "scripts/check-data/banned-patterns.tsv": tsv(["leg", "LEGACY", "-", "ratchet", "-", "old style", "use the new API"]),
      "src/a.txt": "LEGACY(a,b)\n",
      "src/b.txt": "LEGACY(c)\n",
    },
  });
  assert.equal(g.run(["--write-baselines"]).status, 0);
  g.commit("baseline");
  g.git("checkout", "-q", "-b", "feat");
  return g;
}

test("ratchet identifies violations by content and only moves one way", async (t) => {
  await t.test("within the baseline", (t) => {
    const r = ratchetRepo(t).run();
    assert.equal(r.status, 0, out(r));
  });
  await t.test("replacing one violation with another", (t) => {
    const g = ratchetRepo(t);
    g.put("src/b.txt", "LEGACY(d)\n");
    const r = g.run();
    assert.equal(r.status, 1);
    for (const s of ["src/b.txt:1", "old style", "use the new API"]) assert.match(out(r), esc(s));
  });
  await t.test("duplicating a baselined line", (t) => {
    const g = ratchetRepo(t);
    g.put("src/c.txt", "LEGACY(c)\n");
    const r = g.run();
    assert.equal(r.status, 1);
    // Both copies are listed because content is the identity; the counts say
    // how many are over the baseline.
    assert.match(out(r), /2 lines where the baseline allows 1/);
  });
  await t.test("fewer violations need a lower baseline", (t) => {
    const g = ratchetRepo(t);
    fs.unlinkSync(g.at("src/b.txt"));
    const r = g.run();
    assert.equal(r.status, 1);
    assert.match(out(r), /lower the baseline/);
    assert.equal(g.run(["--write-baselines"]).status, 0);
    assert.equal(g.run().status, 0);
  });
  await t.test("the baseline cannot grow relative to the base", (t) => {
    const g = ratchetRepo(t);
    g.put("src/c.txt", "LEGACY(c)\n");
    assert.equal(g.run(["--write-baselines"]).status, 0);
    assert.equal(g.run().status, 1);
  });
  await t.test("moving a file passes", (t) => {
    const g = ratchetRepo(t);
    g.git("mv", "src/b.txt", "src/moved.txt");
    const r = g.run();
    assert.equal(r.status, 0, out(r));
  });
  await t.test("a first baseline passes", (t) => {
    const g = gateRepo(t, {
      files: {
        "scripts/check-data/banned-patterns.tsv": tsv(["leg", "LEGACY", "-", "ratchet", "-", "r", "f"]),
        "src/a.txt": "LEGACY(a)\n",
      },
    });
    g.git("checkout", "-q", "-b", "feat");
    assert.equal(g.run(["--write-baselines"]).status, 0);
    const r = g.run();
    assert.equal(r.status, 0, out(r));
  });
  await t.test("an unresolvable base fails and names CHECK_BASE", (t) => {
    const g = gateRepo(t, {
      branch: "trunk",
      files: {
        "scripts/check-data/banned-patterns.tsv": tsv(["leg", "LEGACY", "-", "ratchet", "-", "r", "f"]),
        "src/a.txt": "LEGACY(a)\n",
      },
    });
    const r = g.run();
    assert.equal(r.status, 1);
    assert.match(out(r), /CHECK_BASE/);
  });
  await t.test("a reformat needs a Ratchet-Reset trailer and cannot add violations", (t) => {
    const g = ratchetRepo(t);
    g.put("src/a.txt", "LEGACY(a, b)\n");
    g.run(["--write-baselines"]);
    g.commit("reformat");
    assert.equal(g.run().status, 1);
    g.git("commit", "-q", "--amend", "-m", "reformat\n\nRatchet-Reset: leg spacing after the formatter upgrade");
    const r = g.run();
    assert.equal(r.status, 0, out(r));
    g.put("src/c.txt", "LEGACY(e)\n");
    g.run(["--write-baselines"]);
    g.commit("more");
    assert.equal(g.run().status, 1);
  });
  await t.test("a passed deadline fails baselined lines", (t) => {
    const g = gateRepo(t, {
      files: {
        "scripts/check-data/banned-patterns.tsv": tsv(["old", "OLDAPI", "-", "ratchet", "2020-01-01", "deprecated", "call newApi"]),
        "src/a.txt": "OLDAPI()\n",
      },
    });
    g.run(["--write-baselines"]);
    g.commit("baseline");
    assert.equal(g.run().status, 1);
  });
});

const LEG_PATTERNS = tsv(["leg", "LEGACY", "-", "ratchet", "-", "old style", "use the new API"]);

// A repository whose ratchet is adopted in a second commit on its default branch.
function adoptedRatchet(t, opts = {}) {
  const g = gateRepo(t, { files: { "src/a.txt": "LEGACY(a)\n" }, ...opts });
  g.put("scripts/check-data/banned-patterns.tsv", LEG_PATTERNS);
  assert.equal(g.run(["--write-baselines"]).status, 0);
  g.commit("adopt the ratchet");
  return g;
}

// Commits a larger baseline, as a contributor who rewrote it would.
function growBaseline(g) {
  g.put("src/c.txt", "LEGACY(c)\n");
  assert.equal(g.run(["--write-baselines"]).status, 0);
  g.commit("grow the baseline");
}

test("base on the default branch", async (t) => {
  await t.test("a committed baseline increase on main fails without a remote", (t) => {
    const g = adoptedRatchet(t);
    growBaseline(g);
    const r = g.run();
    assert.equal(r.status, 1);
    assert.match(out(r), /the baseline grew relative to the base/);
  });
  await t.test("a detached HEAD at the default branch compares with its first parent", (t) => {
    const g = adoptedRatchet(t);
    growBaseline(g);
    g.git("checkout", "-q", "--detach");
    const r = g.run();
    assert.equal(r.status, 1);
    assert.match(out(r), /the baseline grew relative to the base/);
  });
  await t.test("a default branch whose name has a slash is recognized through origin/HEAD", (t) => {
    const g = adoptedRatchet(t, { branch: "dev/main" });
    growBaseline(g);
    g.git("update-ref", "refs/remotes/origin/dev/main", "HEAD");
    g.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/dev/main");
    const r = g.run();
    assert.equal(r.status, 1);
    assert.match(out(r), /the baseline grew relative to the base/);
  });
  await t.test("a parent that cannot be read fails and says to fetch or set CHECK_BASE", (t) => {
    const g = adoptedRatchet(t);
    growBaseline(g);
    const clone = fs.mkdtempSync(path.join(tmpdir(), "gate-shallow-"));
    t.after(() => fs.rmSync(clone, { recursive: true, force: true }));
    const c = spawnSync("git", ["clone", "-q", "--depth", "1", `file://${g.root}`, clone], { env: vars(), encoding: "utf8" });
    assert.equal(c.status, 0, c.stderr);
    const r = spawnSync(BASH, [path.join(clone, "scripts/check.sh")], { cwd: clone, env: vars(), encoding: "utf8" });
    assert.equal(r.status, 1);
    assert.match(out(r), /fetch/);
    assert.match(out(r), /CHECK_BASE/);
  });
  await t.test("--base prints the base alone", (t) => {
    const g = gateRepo(t);
    let r = g.run(["--base"]);
    assert.equal(r.status, 0, out(r));
    assert.equal(r.stdout, "root\n");
    g.put("a.txt", "a\n");
    g.commit("second");
    r = g.run(["--base"]);
    assert.equal(r.stdout, g.git("rev-parse", "HEAD~1") + "\n");
    g.git("checkout", "-q", "-b", "feat");
    r = g.run(["--base"]);
    assert.equal(r.stdout, g.git("rev-parse", "HEAD") + "\n");
    const trunk = gateRepo(t, { branch: "trunk" });
    r = trunk.run(["--base"]);
    assert.notEqual(r.status, 0);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /CHECK_BASE/);
  });
  await t.test("an unresolved base never counts as passed", (t) => {
    const g = gateRepo(t, { branch: "trunk" });
    const today = { CHECK_TODAY: "2030-01-01" };
    assert.equal(g.run([], today).status, 0);
    assert.equal(g.run(["--passed"], today).status, 1);
  });
  await t.test("a commit header that cannot be read is not a first adoption", (t) => {
    const g = adoptedRatchet(t);
    growBaseline(g);
    const bin = path.join(g.root, "..", `${path.basename(g.root)}-bin`);
    fs.mkdirSync(bin);
    t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
    const real = spawnSync("sh", ["-c", "command -v git"], { env: vars(), encoding: "utf8" }).stdout.trim();
    fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh\n[ "$1 $2" = "cat-file commit" ] && exit 1\nexec "${real}" "$@"\n`, { mode: 0o755 });
    const r = g.run([], { PATH: `${bin}:${vars().PATH}` });
    assert.equal(r.status, 1);
    assert.match(out(r), /cannot read the commit HEAD/);
  });
  await t.test("a CHECK_BASE set by check-config.sh is honored", (t) => {
    const g = gateRepo(t, {
      branch: "trunk",
      config: `CHECK_BASE=$(git rev-parse HEAD)\n${PASSING_CONFIG}`,
      files: { "scripts/check-data/banned-patterns.tsv": LEG_PATTERNS, "src/a.txt": "LEGACY(a)\n" },
    });
    assert.equal(g.run(["--write-baselines"]).status, 0);
    const r = g.run();
    assert.equal(r.status, 0, out(r));
    assert.equal(g.run(["--base"]).stdout, g.git("rev-parse", "HEAD") + "\n");
  });
  await t.test("a baseline that exists at the base but cannot be read fails", (t) => {
    const g = adoptedRatchet(t);
    growBaseline(g);
    const bin = path.join(g.root, "..", `${path.basename(g.root)}-bin`);
    fs.mkdirSync(bin);
    t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
    const real = spawnSync("sh", ["-c", "command -v git"], { env: vars(), encoding: "utf8" }).stdout.trim();
    fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh\n[ "$1" = show ] && exit 128\nexec "${real}" "$@"\n`, { mode: 0o755 });
    const r = g.run([], { PATH: `${bin}:${vars().PATH}` });
    assert.equal(r.status, 1);
    assert.match(out(r), /cannot read scripts\/check-data\/ratchet\/leg\.txt at/);
  });
  await t.test("--base prints only the base when check-config.sh writes to stdout", (t) => {
    const g = gateRepo(t, { config: `echo Loading toolchain\n${PASSING_CONFIG}` });
    const r = g.run(["--base"]);
    assert.equal(r.stdout, "root\n");
  });
  await t.test("control: a baseline in the root commit is a first adoption", (t) => {
    const g = gateRepo(t, { files: { "scripts/check-data/banned-patterns.tsv": LEG_PATTERNS, "src/a.txt": "LEGACY(a)\n" } });
    assert.equal(g.run(["--write-baselines"]).status, 0);
    g.git("add", "-A");
    g.git("commit", "-q", "--amend", "--no-edit");
    const r = g.run();
    assert.equal(r.status, 0, out(r));
  });
  await t.test("control: a pass on main is recorded", (t) => {
    const g = adoptedRatchet(t);
    const today = { CHECK_TODAY: "2030-01-01" };
    assert.equal(g.run([], today).status, 0);
    assert.equal(g.run(["--passed"], today).status, 0);
  });
});

for (const mode of ["ratchet", "ban"]) {
  test(`duplicate pattern id across ratchet and ${mode} preserves the baseline`, (t) => {
    const g = ratchetRepo(t);
    const baseline = g.at("scripts/check-data/ratchet/leg.txt");
    const before = fs.readFileSync(baseline, "utf8");
    g.put("src/new.txt", "LEGACY(new)\n");
    g.put("scripts/check-data/banned-patterns.tsv", tsv(
      ["leg", "LEGACY", "-", "ratchet", "-", "old style", "use the new API"],
      ["leg", "NOMATCH", "-", mode, "-", "other", "fix it"],
    ));
    const scan = g.run();
    const write = g.run(["--write-baselines"]);
    assert.notEqual(write.status, 0, out(write));
    assert.equal(fs.readFileSync(baseline, "utf8"), before);
    assert.notEqual(scan.status, 0, out(scan));
    assert.match(out(scan), /banned-patterns\.tsv:3: duplicate id leg/);
  });
}

test("banned patterns: scan errors fail instead of matching nothing", async (t) => {
  await t.test("an invalid pattern fails the check and leaves baselines alone", (t) => {
    const g = ratchetRepo(t);
    const before = fs.readFileSync(g.at("scripts/check-data/ratchet/leg.txt"), "utf8");
    g.put("scripts/check-data/banned-patterns.tsv", tsv(["leg", "LEGACY(", "-", "ratchet", "-", "old style", "use the new API"]));
    assert.match(out(g.run()), /banned-patterns\.tsv:2: git grep failed with status \d+/);
    assert.notEqual(g.run(["--write-baselines"]).status, 0);
    assert.equal(fs.readFileSync(g.at("scripts/check-data/ratchet/leg.txt"), "utf8"), before);
  });
  await t.test("a last row without a newline is scanned", (t) => {
    const g = gateRepo(t, { files: { "src/a.txt": "LEGACY\n", "scripts/check-data/banned-patterns.tsv": tsv(["leg", "LEGACY", "-", "ban", "-", "r", "f"]).replace(/\n$/, "") } });
    assert.match(out(g.run()), /src\/a\.txt:1: \[leg\]/);
  });
});

test("pre-push skips a passed HEAD and refuses other commits and dirty trees", (t) => {
  const remote = fs.mkdtempSync(path.join(tmpdir(), "gate-remote-"));
  t.after(() => fs.rmSync(remote, { recursive: true, force: true }));
  spawnSync("git", ["init", "-q", "--bare", "-b", "main", remote], { env: vars() });
  const g = gateRepo(t, {
    config: `tool_versions() { echo t; }
register_checks() {
  check marker fast "none" -- touch "$PWD/../fast-ran-$(basename "$PWD")"
}
`,
  });
  g.git("config", "core.hooksPath", ".githooks");
  g.git("remote", "add", "origin", remote);
  const marker = path.join(path.dirname(g.root), `fast-ran-${path.basename(g.root)}`);
  t.after(() => fs.rmSync(marker, { force: true }));
  const push = (cwd, ...args) => spawnSync("git", ["push", "origin", ...args], { cwd, env: vars(), encoding: "utf8" });

  assert.equal(g.run().status, 0);
  fs.rmSync(marker, { force: true });
  let r = push(g.root, "main");
  assert.equal(r.status, 0, out(r));
  assert.match(out(r), /already passed/);
  assert.equal(fs.existsSync(marker), false);

  g.git("checkout", "-q", "-b", "other");
  g.put("o.txt", "o\n");
  g.commit("other");
  g.git("checkout", "-q", "main");
  r = push(g.root, "other");
  assert.notEqual(r.status, 0);
  assert.match(out(r), /check it out/);
  assert.equal(fs.existsSync(marker), false);

  g.put("scripts/check-config.sh", fs.readFileSync(g.at("scripts/check-config.sh"), "utf8") + "\n");
  r = push(g.root, "main");
  assert.notEqual(r.status, 0);
  assert.match(out(r), /uncommitted changes/);
  g.git("checkout", "--", ".");

  const state = () => [
    g.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads", "refs/tags"),
    g.git("config", "--local", "--list"),
  ];
  const wt = path.join(path.dirname(g.root), `${path.basename(g.root)}-wt`);
  t.after(() => fs.rmSync(wt, { recursive: true, force: true }));
  // The push from this worktree runs the marker check there too.
  t.after(() => fs.rmSync(`${marker}-wt`, { force: true }));
  g.git("worktree", "add", "-q", wt, "-b", "wtb");
  const before = state();
  r = push(wt, "wtb");
  assert.equal(r.status, 0, out(r));
  assert.deepEqual(state(), before);
});

test("the default branch takes only a commit that passed the full check", (t) => {
  for (const branch of ["main", "trunk", "a main this clone does not know"]) {
    const unknown = branch.startsWith("a ");
    const target = unknown ? "main" : branch;
    const g = withRemote(t, { branch: target });
    if (unknown) g.git("remote", "set-head", "origin", "--delete");
    const push = (name) => spawnSync("git", ["push", "origin", `HEAD:refs/heads/${name}`], { cwd: g.root, env: vars(), encoding: "utf8" });
    g.put("broken", "");
    g.commit("breaks the full tier");
    const side = push("side");
    assert.equal(side.status, 0, out(side));
    assert.equal(g.run(["--passed"]).status, 0);
    assert.equal(g.run(["--passed", "full"]).status, 1);
    const refused = push(target);
    assert.notEqual(refused.status, 0);
    assert.match(out(refused), /remove the file broken/);
    g.git("rm", "-q", "broken");
    g.commit("mends it");
    const landed = push(target);
    assert.equal(landed.status, 0, out(landed));
    assert.match(out(landed), /-- thorough: ok/);
  }
});

const FORMAL_HEAD = "# name\tcommand\tcovers\tsynced\ttier\tproperty\n";

// A repository whose formal.tsv row covers src/queue/* and is synced at the
// commit that created the covered code.
function formalRepo(t, { tier = "manual", command = "true", covers = "src/queue/*" } = {}) {
  const g = gateRepo(t, { files: { "src/queue/queue.js": "export const q = [];\n", "src/other.js": "x\n" } });
  const synced = g.git("rev-parse", "HEAD");
  const row = (sha, extra = {}) =>
    FORMAL_HEAD + [extra.name ?? "queue", extra.command ?? command, extra.covers ?? covers, sha, extra.tier ?? tier, "no item is lost"].join("\t") + "\n";
  g.put("scripts/check-data/formal.tsv", row(synced));
  g.commit("record formal check");
  return { ...g, synced, row };
}

test("formal drift fails when covered code changes after the synced commit", async (t) => {
  await t.test("a committed change", (t) => {
    const g = formalRepo(t);
    g.put("src/queue/queue.js", "export const q = [1];\n");
    g.commit("change queue");
    const r = g.run(["--fast"]);
    assert.equal(r.status, 1);
    for (const s of ["queue", "true", "src/queue/queue.js"]) assert.match(out(r), esc(s));
    assert.match(out(r), new RegExp(g.synced.slice(0, 12)));
  });
  await t.test("a working-tree change", (t) => {
    const g = formalRepo(t);
    g.put("src/queue/queue.js", "export const q = [2];\n");
    assert.equal(g.run(["--fast"]).status, 1);
  });
  await t.test("an untracked file", (t) => {
    const g = formalRepo(t);
    g.put("src/queue/new.js", "x\n");
    assert.equal(g.run(["--fast"]).status, 1);
  });
  await t.test("a rename out of the covered paths", (t) => {
    const g = formalRepo(t);
    g.git("mv", "src/queue/queue.js", "src/moved.js");
    g.commit("move");
    assert.equal(g.run(["--fast"]).status, 1);
  });
  await t.test("a deletion", (t) => {
    const g = formalRepo(t);
    g.git("rm", "-q", "src/queue/queue.js");
    g.commit("delete");
    assert.equal(g.run(["--fast"]).status, 1);
  });
  await t.test("a covered path with a space", (t) => {
    const g = formalRepo(t, { covers: "src/my queue/*" });
    g.put("src/my queue/a.js", "x\n");
    assert.equal(g.run(["--fast"]).status, 1);
  });
});

test("formal drift fails when git cannot list changed paths", (t) => {
  const g = formalRepo(t);
  g.put("scripts/check-config.sh", `${PASSING_CONFIG}
git() {
  if [ "$1" = diff ] && [ "$2" = --name-only ]; then echo "diff failed" >&2; return 128; fi
  command git "$@"
}
`);
  const result = g.run(["--fast"]);
  assert.equal(result.status, 1, out(result));
  assert.match(out(result), /diff failed/);
  assert.match(out(result), /formal drift: FAILED/);
});

test("formal drift passes unrelated changes, reverted edits and a synced update", async (t) => {
  await t.test("an unrelated change", (t) => {
    const g = formalRepo(t);
    g.put("src/other.js", "y\n");
    g.commit("other");
    const r = g.run(["--fast"]);
    assert.equal(r.status, 0, out(r));
  });
  await t.test("a staged change reverted in the working tree", (t) => {
    const g = formalRepo(t);
    g.put("src/queue/queue.js", "export const q = [3];\n");
    g.git("add", "src/queue/queue.js");
    g.put("src/queue/queue.js", "export const q = [];\n");
    const r = g.run(["--fast"]);
    assert.equal(r.status, 0, out(r));
  });
  await t.test("updating synced after the covered change", (t) => {
    const g = formalRepo(t);
    g.put("src/queue/queue.js", "export const q = [4];\n");
    g.commit("change queue");
    const head = g.git("rev-parse", "HEAD");
    const sync = g.run(["--sync-formal", "queue"]);
    assert.equal(sync.status, 0, out(sync));
    assert.equal(fs.readFileSync(g.at("scripts/check-data/formal.tsv"), "utf8"), g.row(head));
    g.commit("resync");
    const r = g.run(["--fast"]);
    assert.equal(r.status, 0, out(r));
  });
});

test("formal sync records the full commit in a SHA-256 repository", (t) => {
  let g;
  try {
    g = gateRepo(t, { objectFormat: "sha256" });
  } catch (err) {
    if (/^git init .*--object-format=sha256: .*?(unknown option|unknown hash|unsupported hash)/i.test(err.message)) {
      return t.skip("Git lacks SHA-256 repository support");
    }
    throw err;
  }
  const head = g.git("rev-parse", "HEAD");
  assert.match(head, /^[0-9a-f]{64}$/);
  const file = "scripts/check-data/formal.tsv";
  const row = (revision) => `queue\ttrue\tsrc/*\t${revision}\tmanual\tno item is lost\n`;
  g.put(file, row("pending"));
  const sync = g.run(["--sync-formal", "queue"]);
  assert.equal(sync.status, 0, out(sync));
  assert.equal(fs.readFileSync(g.at(file), "utf8"), row(head));
  g.commit("record verified revision");
  const fast = g.run(["--fast"]);
  assert.equal(fast.status, 0, out(fast));
  g.put(file, row(head.slice(0, 40)));
  assert.equal(g.run(["--fast"]).status, 1);
});

test("formal sync runs only the requested check and replaces its pending revision", (t) => {
  const g = formalRepo(t);
  const record = "scripts/check-data/formal.tsv";
  const row = (sha) => (g.row(g.synced, { name: "other", command: "exit 1" }) +
    g.row(sha, { command: "echo ran-queue" })).replaceAll("\n", "\r\n");
  g.put(record, row("pending"));
  assert.equal(g.run(["--fast"]).status, 1);
  assert.notEqual(g.run(["--sync-formal", "unknown"]).status, 0);
  assert.equal(fs.readFileSync(g.at(record), "utf8"), row("pending"));
  const result = g.run(["--sync-formal", "queue"]);
  assert.equal(result.status, 0, out(result));
  assert.match(result.stdout, /^ran-queue\r?$/m);
  assert.equal(fs.readFileSync(g.at(record), "utf8"), row(g.git("rev-parse", "HEAD")));
  assert.equal(g.run(["--fast"]).status, 0);
});

for (const [scenario, command, prepare, suffix = ""] of [
  ["a failed proof build", "echo build-failed >&2; exit 2"],
  ["a file created during the check", "touch src/queue/new.js"],
  ["a commit during the check", "git commit --allow-empty -qm unexpected"],
  ["a concurrent registry edit", "echo '# keep' >> scripts/check-data/formal.tsv", null, "# keep\n"],
  ["an uncommitted change", "echo ran-queue", (g) => g.put("src/queue/queue.js", "changed")],
  ["duplicate names", "echo ran-queue", (g, file) => g.put(file, g.row(g.synced).repeat(2))],
]) {
  test(`formal sync refuses ${scenario} without advancing the revision`, (t) => {
    const g = formalRepo(t, { command });
    const record = "scripts/check-data/formal.tsv";
    prepare?.(g, record);
    const before = fs.readFileSync(g.at(record), "utf8");
    const result = g.run(["--sync-formal", "queue"]);
    assert.notEqual(result.status, 0, out(result));
    assert.doesNotMatch(out(result), /ran-queue/);
    if (command.includes("build-failed")) assert.match(out(result), /build-failed/);
    assert.equal(fs.readFileSync(g.at(record), "utf8"), before + suffix);
  });
}

test("formal.tsv rows are validated", async (t) => {
  const bad = (t, text) => {
    const g = formalRepo(t);
    g.put("scripts/check-data/formal.tsv", text(g));
    return g.run(["--fast"]);
  };
  await t.test("an unknown synced commit", (t) => assert.equal(bad(t, (g) => g.row("0".repeat(40))).status, 1));
  await t.test("a synced commit that is not an ancestor", (t) => {
    const g = formalRepo(t);
    g.git("checkout", "-q", "-b", "side");
    g.put("side.txt", "s\n");
    g.commit("side");
    const side = g.git("rev-parse", "HEAD");
    g.git("checkout", "-q", "main");
    g.put("scripts/check-data/formal.tsv", g.row(side));
    assert.equal(g.run(["--fast"]).status, 1);
  });
  await t.test("a short synced value", (t) => assert.equal(bad(t, (g) => g.row(g.synced.slice(0, 7))).status, 1));
  await t.test("a repeated name", (t) => assert.equal(bad(t, (g) => g.row(g.synced) + g.row(g.synced).split("\n")[1] + "\n").status, 1));
  await t.test("an empty field", (t) => {
    const r = bad(t, (g) => g.row(g.synced, { command: "" }));
    assert.equal(r.status, 1);
    assert.match(out(r), /formal\.tsv:2: expected a unique name/);
    assert.doesNotMatch(out(r), /does not exist/);
  });
  await t.test("a bad tier", (t) => assert.equal(bad(t, (g) => g.row(g.synced, { tier: "often" })).status, 1));
  await t.test("covers of - (a row that can never drift)", (t) => assert.equal(bad(t, (g) => g.row(g.synced, { covers: "-" })).status, 1));
  await t.test("CRLF lines are fine", (t) => {
    const r = bad(t, (g) => g.row(g.synced).replaceAll("\n", "\r\n"));
    assert.equal(r.status, 0, out(r));
  });
});

test("a full-tier formal row becomes a full check that rule tags can name", (t) => {
  const g = formalRepo(t, { tier: "full", command: "touch formal-ran" });
  g.put(".ai/rules/main.md", "- Keep the queue invariant [check: formal:queue]\n");
  g.commit("rule");
  const list = g.run(["--list"]);
  assert.match(list.stdout, /^formal:queue$/m);
  assert.match(list.stdout, /^formal drift$/m);
  let r = g.run(["--fast"]);
  assert.equal(r.status, 0, out(r));
  assert.equal(fs.existsSync(g.at("formal-ran")), false);
  r = g.run();
  assert.equal(fs.existsSync(g.at("formal-ran")), true, out(r));
  const manual = formalRepo(t);
  assert.doesNotMatch(manual.run(["--list"]).stdout, /formal:queue/);
});
