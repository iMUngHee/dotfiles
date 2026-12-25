// assets/check.sh: rule tags in CONVENTIONS and other registered rule documents.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import test from "node:test";
import { RULES_CONFIG, esc, gateRepo, out, tsv, vars } from "./project-bootstrap-fixture.mjs";

test("rule tags", async (t) => {
  const rules = (t, body) => {
    const g = gateRepo(t, {
      files: {
        "scripts/check-data/banned-patterns.tsv": tsv(["leg", "LEGACY", "-", "ban", "-", "r", "f"]),
        ".ai/rules/main.md": body,
      },
    });
    return g.run(["--fast"]);
  };
  const fails = {
    "missing": "- Do the thing\n",
    "unknown name": "- Do the thing [check: nope]\n",
    "empty reason": "- Do the thing [unchecked: ]\n",
    "empty check list": "- Do the thing [check: ]\n",
    "two tags": "- Do the thing [check: lint] [unchecked: why]\n",
  };
  for (const [name, body] of Object.entries(fails)) {
    await t.test(`fails: ${name}`, (t) => assert.equal(rules(t, body).status, 1));
  }
  const passes = {
    "check name": "- Lint everything [check: lint]\n",
    "banned id": "- No legacy calls [check: banned:leg]\n",
    "unchecked with reason": "- Name things well [unchecked: needs judgment]\n",
    "fenced example": "---\npaths:\n  - \"src/**\"\n---\n- Rule [check: lint]\n\n```md\n- not a rule\n```\n",
    "multi-line item": "- A long rule that\n  continues here [check: lint]\n",
    "CRLF": "- Rule [check: lint]\r\n- Other [unchecked: judgment]\r\n",
    "a one-word unchecked reason, which the original grammar keeps accepting": "- Rule [unchecked: review]\n",
  };
  for (const [name, body] of Object.entries(passes)) {
    await t.test(`passes: ${name}`, (t) => {
      const r = rules(t, body);
      assert.equal(r.status, 0, out(r));
    });
  }
});

test("rule tags: registration and legacy compatibility", async (t) => {
  const listed = (g) => g.run(["--list"]).stdout.split("\n");
  await t.test("(a) .ai/rules only keeps the legacy behaviour", (t) => {
    const g = gateRepo(t, { files: { ".ai/rules/main.md": "- Rule [check: lint]\n* untagged legacy list\n" } });
    assert.ok(listed(g).includes("rule tags"));
    const r = g.run(["--fast"]);
    assert.equal(r.status, 0, out(r));
  });
  await t.test("(b) an empty .ai/rules still registers", (t) => {
    const g = gateRepo(t, { files: { ".ai/rules/.keep": "" } });
    assert.ok(listed(g).includes("rule tags"));
  });
  await t.test("(c) neither source registers nothing", (t) => {
    const g = gateRepo(t);
    assert.ok(!listed(g).includes("rule tags"));
  });
  await t.test("(d) rule_files alone registers and checks", (t) => {
    const g = gateRepo(t, { config: RULES_CONFIG("  echo CONVENTIONS.md"), files: { "CONVENTIONS.md": "# Conventions\n\n- Owned rule\n" } });
    assert.ok(listed(g).includes("rule tags"));
    const r = g.run(["--fast"]);
    assert.equal(r.status, 1);
    assert.match(out(r), /CONVENTIONS\.md:3/);
  });
  await t.test("(e) both sources are checked once each", (t) => {
    const g = gateRepo(t, {
      config: RULES_CONFIG("  echo CONVENTIONS.md\n  echo CONVENTIONS.md"),
      files: { ".ai/rules/main.md": "- Legacy [check: lint]\n", "CONVENTIONS.md": "- Owned [unchecked: judged in review]\n" },
    });
    const r = g.run(["--fast"]);
    assert.equal(r.status, 0, out(r));
    g.put(".ai/rules/main.md", "- Legacy untagged\n");
    g.commit("break legacy");
    const bad = g.run(["--fast"]);
    assert.equal(bad.status, 1);
    assert.equal(out(bad).match(/main\.md:1/g).length, 1);
    g.put("CONVENTIONS.md", "- Owned untagged\n");
    g.commit("break strict");
    const twice = g.run(["--fast"]);
    assert.equal(out(twice).match(/CONVENTIONS\.md:1/g).length, 1);
  });
  await t.test("(f) a failing function or a missing path fails by name", async (t) => {
    const fn = gateRepo(t, { config: RULES_CONFIG("  return 3") });
    const r1 = fn.run(["--fast"]);
    assert.equal(r1.status, 1);
    assert.match(out(r1), /rule_files.*3/);
    const missing = gateRepo(t, { config: RULES_CONFIG("  echo NOPE.md") });
    const r2 = missing.run(["--fast"]);
    assert.equal(r2.status, 1);
    assert.match(out(r2), /NOPE\.md/);
  });
  await t.test("(i) the legacy grammar is unchanged under .ai/rules", (t) => {
    const g = gateRepo(t, { files: { ".ai/rules/main.md": "* untagged star item\n1. untagged ordered item\n" } });
    const r = g.run(["--fast"]);
    assert.equal(r.status, 0, out(r));
  });
  await t.test("(q) --list prints rule tags without running a failing rule_files", (t) => {
    const g = gateRepo(t, { config: RULES_CONFIG("  touch rule-files-ran\n  return 1") });
    const r = g.run(["--list"]);
    assert.equal(r.status, 0, out(r));
    assert.match(r.stdout, /^rule tags$/m);
    assert.equal(fs.existsSync(g.at("rule-files-ran")), false);
  });
});

test("rule tags: the closed grammar for registered documents", async (t) => {
  const doc = (t, body, extraFiles = {}) => {
    const g = gateRepo(t, { config: RULES_CONFIG("  echo CONVENTIONS.md"), files: { "CONVENTIONS.md": body, ...extraFiles } });
    return g.run(["--fast"]);
  };
  const fails = {
    "(g) untagged star item": "# C\n\nGuides: see below.\n\n* Owned rule\n",
    "(g) untagged 2. item": "2. Owned rule\n",
    "(g) untagged 1) item": "1) Owned rule\n",
    "(j) one-space indented item": " - Indented rule\n",
    "(j) tab after the marker": "-\tTabbed rule\n",
    "(l) a marker-only item": "-\n  Rule on the next line\n",
    "(n) an indented marker right after an item": "- Parent [check: lint]\n  - Child\n",
    "(n) an indented marker after a blank line": "- Parent [check: lint]\n\n    - Child\n",
    "(n) a column-0 item right after a paragraph": "Some paragraph\n- Untagged rule\n",
    "(x) an unterminated fence": "- Rule [check: lint]\n```\n- Swallowed rule [check: lint]\n",
    "(z) a list inside a block quote": "> - Quoted rule with no tag\n",
  };
  await t.test("an unchecked reason of one word fails and names what to write", (t) => {
    const r = doc(t, "- Owned rule [unchecked: review]\n");
    assert.equal(r.status, 1);
    assert.match(out(r), /CONVENTIONS\.md:1: \[unchecked: review\] needs a reason that says why no check decides it/);
  });
  for (const [name, body] of Object.entries(fails)) {
    await t.test(`fails: ${name}`, (t) => assert.equal(doc(t, body).status, 1));
  }
  const passes = {
    "(g) paragraphs, tables and link paragraphs": "# C\n\nFollows [Google](https://example.com).\n\n| Area | Guide |\n| --- | --- |\n| x | y |\n\nScoped rules live in [.ai/rules](.ai/rules/main.md).\n\n- Owned rule [unchecked: judged in review]\n",
    "(h) four-backtick fence holding three backticks": "````md\n```\n- not a rule\n```\n````\n- Rule [check: lint]\n",
    "(l) a wrapped item tagged on its continuation": "- A long rule that\n  continues here [check: lint]\n",
  };
  for (const [name, body] of Object.entries(passes)) {
    await t.test(`passes: ${name}`, (t) => {
      const r = doc(t, body);
      assert.equal(r.status, 0, out(r));
    });
  }
  await t.test("(j) a backtick fence with a backtick in its info string does not hide a rule", (t) => {
    const r = doc(t, "``` a`b\n- Hidden rule\n");
    assert.match(out(r), /CONVENTIONS\.md:2: end the rule/);
    assert.doesNotMatch(out(r), /close this fence/);
  });
  await t.test("an HTML comment cannot hide a rule", (t) => {
    const r = doc(t, "<!--\n~~~\n-->\n- Untagged rule\n~~~\n");
    assert.equal(r.status, 1);
    assert.match(out(r), /CONVENTIONS\.md:1: rule files take no HTML comments/);
  });
  await t.test("(h) a closing fence with trailing text does not close", (t) => {
    const r = doc(t, "```\nexample\n``` more\n- After rule [check: lint]\n");
    assert.equal(r.status, 1);
    assert.match(out(r), /CONVENTIONS\.md:1: close this fence/);
  });
  await t.test("(x) the legacy grammar keeps its own fence handling", (t) => {
    const g = gateRepo(t, { files: { ".ai/rules/main.md": "- Rule [check: lint]\n```\n- Swallowed\n" } });
    const r = g.run(["--fast"]);
    assert.equal(r.status, 0, out(r));
  });
  await t.test("(p) the item after an indented fence is checked", (t) => {
    const r = doc(t, "- Parent\n  ~~~\n  code [check: lint]\n- Untagged rule\n");
    assert.equal(r.status, 1);
    assert.match(out(r), /CONVENTIONS\.md:4: end the rule/);
    assert.doesNotMatch(out(r), /CONVENTIONS\.md:1:/);
  });
  await t.test("(p) a two-space closing fence closes a column-0 fence", (t) => {
    const r = doc(t, "~~~\nexample\n  ~~~\n- Untagged rule\n");
    assert.match(out(r), /CONVENTIONS\.md:4: end the rule/);
  });
  await t.test("frontmatter is not skipped in a registered document", (t) => {
    const r = doc(t, "---\n- Untagged\n");
    assert.match(out(r), /CONVENTIONS\.md:2: end the rule/);
  });
  await t.test("a number of ten digits is not a list marker", (t) => {
    const r = doc(t, "1234567890. prose\n\n- Rule [check: lint]\n");
    assert.equal(r.status, 0, out(r));
  });
  await t.test("(x) an unterminated fence names its opening line", (t) => {
    const r = doc(t, "- Rule [check: lint]\n```\n- Swallowed\n");
    assert.match(out(r), /CONVENTIONS\.md:2/);
  });
  await t.test("(n) the nested-list failure explains itself", (t) => {
    const r = doc(t, "- Parent [check: lint]\n  - Child\n");
    assert.match(out(r), /nested/i);
  });
});

test("rule tags: registered paths are canonical, tracked and not aliased", async (t) => {
  const withPath = (t, emit, files = {}, setup) => {
    const g = gateRepo(t, { config: RULES_CONFIG(`  echo '${emit}'`), files: { ".ai/rules/x.md": "* legacy untagged\n", ...files } });
    if (setup) { setup(g); g.commit("setup"); }
    return g.run(["--fast"]);
  };
  await t.test("(k) ./.ai/rules/x.md is checked once with the legacy grammar", (t) => {
    const r = withPath(t, "./.ai/rules/x.md");
    assert.equal(r.status, 0, out(r));
    const g = gateRepo(t, { config: RULES_CONFIG("  echo ./.ai/rules/x.md\n  echo .ai/rules/x.md"), files: { ".ai/rules/x.md": "- untagged\n" } });
    const twice = g.run(["--fast"]);
    assert.equal(twice.status, 1);
    assert.equal(out(twice).match(/x\.md:1/g).length, 1);
  });
  await t.test("(k) .//CONVENTIONS.md normalizes to CONVENTIONS.md", (t) => {
    const g = gateRepo(t, { config: RULES_CONFIG("  echo './/CONVENTIONS.md'"), files: { "CONVENTIONS.md": "- Rule [check: lint]\n" } });
    const r = g.run(["--fast"]);
    assert.equal(r.status, 0, out(r));
  });
  await t.test("a file named like an awk assignment is still checked", (t) => {
    const g = gateRepo(t, { config: RULES_CONFIG("  echo 'guide=rules.md'"), files: { "guide=rules.md": "- Untagged\n" } });
    const r = g.run(["--fast"]);
    assert.equal(r.status, 1);
    assert.match(out(r), /guide=rules\.md:1/);
  });
  for (const bad of ["/etc/passwd", "../x.md", ".ai/./rules/x.md", ".ai/rules/../rules/x.md"]) {
    await t.test(`(k) rejects ${bad}`, (t) => {
      const r = withPath(t, bad);
      assert.equal(r.status, 1);
      assert.match(out(r), esc(bad));
    });
  }
  await t.test("(q) a symlinked file is rejected", (t) => {
    const r = withPath(t, ".claude/rules/x.md", {}, (g) => {
      fs.mkdirSync(g.at(".claude/rules"), { recursive: true });
      fs.symlinkSync("../../.ai/rules/x.md", g.at(".claude/rules/x.md"));
    });
    assert.equal(r.status, 1);
    assert.match(out(r), /\.claude\/rules\/x\.md/);
  });
  await t.test("(s) a path through a symlinked directory is rejected", (t) => {
    const r = withPath(t, "alias/x.md", {}, (g) => fs.symlinkSync(".ai/rules", g.at("alias")));
    assert.equal(r.status, 1);
    assert.match(out(r), /alias\/x\.md: alias is a symlink/);
  });
  await t.test("a path Git records as a symlink is rejected even when checked out as a file", (t) => {
    const g = gateRepo(t, { config: RULES_CONFIG("  echo CONVENTIONS.md"), files: { "docs/rules.md": "- Untagged\n" } });
    const blob = spawnSync("git", ["hash-object", "-w", "--stdin"], { cwd: g.root, env: vars(), input: "docs/rules.md", encoding: "utf8" }).stdout.trim();
    g.git("update-index", "--add", "--cacheinfo", `120000,${blob},CONVENTIONS.md`);
    g.git("commit", "-qm", "symlink entry");
    g.put("CONVENTIONS.md", "docs/rules.md");
    const r = g.run(["--fast"]);
    assert.equal(r.status, 1);
    assert.match(out(r), /CONVENTIONS\.md: git records it as a symlink/);
  });
  await t.test("(t) CONVENTIONS outside .ai/rules is strict; the same text under .ai/rules is legacy", (t) => {
    const strict = withPath(t, "CONVENTIONS.md", { "CONVENTIONS.md": "* untagged\n" });
    assert.equal(strict.status, 1);
    const legacy = withPath(t, ".ai/rules/x.md");
    assert.equal(legacy.status, 0, out(legacy));
  });
  await t.test("(v) a case alias of a tracked path is rejected", (t) => {
    const r = withPath(t, ".AI/RULES/x.md");
    assert.equal(r.status, 1);
    assert.match(out(r), /\.AI\/RULES\/x\.md/);
  });
  await t.test("(v) a tracked non-ASCII path is accepted with git's default quotePath", (t) => {
    const g = gateRepo(t, { config: RULES_CONFIG("  echo '규칙.md'"), files: { "규칙.md": "- Rule [check: lint]\n" } });
    const r = g.run(["--fast"]);
    assert.equal(r.status, 0, out(r));
  });
  await t.test("(o) an untracked path is rejected by name", (t) => {
    const g = gateRepo(t, { config: RULES_CONFIG("  echo NEW.md") });
    g.put("NEW.md", "- Rule [check: lint]\n");
    const r = g.run(["--fast"]);
    assert.equal(r.status, 1);
    assert.match(out(r), /NEW\.md/);
  });
});
