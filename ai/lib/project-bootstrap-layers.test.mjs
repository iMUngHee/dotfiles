// assets/check-layers.sh: the layer policy.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { BASH, esc, gateAsset, gateRepo, out, vars } from "./project-bootstrap-fixture.mjs";

const layersAsset = new URL("../skills/project-bootstrap/assets/check-layers.sh", import.meta.url);

// Prints `from<TAB>to` for each import in src/**/*.js: a relative import is
// resolved to a canonical repository path, anything else becomes ext:<name>.
// A file with no imports is declared as file<TAB>path so that it is still classified.
const EDGES = `#!/bin/bash
set -euo pipefail
[ -z "\${EDGES_FAIL:-}" ] || exit 7
git ls-files 'src/*.js' | while IFS= read -r f; do
  grep -q 'from "' "$f" || { printf 'file\\t%s\\n' "$f"; continue; }
  { grep -oE 'from "[^"]+"' "$f" || true; } | sed -E 's/from "(.*)"/\\1/' | while IFS= read -r spec; do
    case "$spec" in
      ./*|../*) printf '%s\\t%s\\n' "$f" "$(awk -v d="$(dirname "$f")" -v s="$spec" 'BEGIN { n = split(d "/" s, p, "/"); o = 0; for (i = 1; i <= n; i++) { if (p[i] == "." || p[i] == "") continue; if (p[i] == "..") { o--; continue }; q[++o] = p[i] }; out = q[1]; for (i = 2; i <= o; i++) out = out "/" q[i]; print out }')" ;;
      *) printf '%s\\text:%s\\n' "$f" "$spec" ;;
    esac
  done
done
`;

const LAYERS_CONFIG = `tool_versions() { echo fixture-tools; }
register_checks() {
  check lint fast "run the linter" -- true
  check layers fast "move the import or change the layer policy" -- bash scripts/check-layers.sh --doc ARCHITECTURE.md -- bash scripts/edges.sh
}
rule_files() {
  echo CONVENTIONS.md
}
`;

const LAYER_POLICY = "layer\tdomain\tsrc/domain/*\nlayer\thttp\tsrc/http/*\nallow\thttp\tdomain\n";

function layerRepo(t, { policy = LAYER_POLICY, files = {}, branch = "main" } = {}) {
  return gateRepo(t, {
    branch,
    config: LAYERS_CONFIG,
    files: {
      "scripts/check-layers.sh": fs.readFileSync(layersAsset),
      "scripts/edges.sh": EDGES,
      ...(policy === null ? {} : { "scripts/check-data/layers.tsv": policy }),
      "src/domain/model.js": "export const x = 1;\n",
      "src/http/handler.js": 'import { x } from "../domain/model.js";\n',
      "ARCHITECTURE.md": "# Architecture\n\nTwo layers: domain and http. The allowed directions are in [the layer policy](scripts/check-data/layers.tsv).\n",
      "CONVENTIONS.md": "# Conventions\n\nLayer dependencies are owned by [the layer policy](scripts/check-data/layers.tsv) and enforced by the `layers` check.\n\n- Domain functions return typed errors and never build HTTP responses. [unchecked: judged in review]\n",
      "AGENTS.md": "# Agents\n\nStructure: [ARCHITECTURE.md](ARCHITECTURE.md). Rules: [CONVENTIONS.md](CONVENTIONS.md).\n",
      ...files,
    },
  });
}

test("checkout example: the documented layer policy rejects a real forbidden import", async (t) => {
  await t.test("the allowed import passes and the documents link up", (t) => {
    const g = layerRepo(t);
    const r = g.run(["--fast"]);
    assert.equal(r.status, 0, out(r));
    for (const [doc, target] of [["AGENTS.md", "ARCHITECTURE.md"], ["AGENTS.md", "CONVENTIONS.md"], ["CONVENTIONS.md", "scripts/check-data/layers.tsv"], ["ARCHITECTURE.md", "scripts/check-data/layers.tsv"]]) {
      assert.match(fs.readFileSync(g.at(doc), "utf8"), esc(`](${target})`));
      assert.ok(fs.existsSync(g.at(target)), `${doc} -> ${target}`);
    }
    assert.doesNotMatch(fs.readFileSync(g.at("CONVENTIONS.md"), "utf8"), /allow\t|src\/http\/\*|src\/domain\/\*/);
  });
  await t.test("a forbidden import fails with a hint naming ARCHITECTURE.md", (t) => {
    const g = layerRepo(t);
    g.put("src/domain/model.js", 'import { h } from "../http/handler.js";\nexport const x = 1;\n');
    g.commit("forbidden");
    const r = g.run(["--fast"]);
    assert.equal(r.status, 1);
    assert.match(out(r), /src\/domain\/model\.js \(domain\) depends on src\/http\/handler\.js \(http\).*described in ARCHITECTURE\.md/);
  });
  await t.test("an extractor failure cannot pass", (t) => {
    const g = layerRepo(t);
    const r = g.run(["--fast"], { EDGES_FAIL: "1" });
    assert.equal(r.status, 1);
    assert.match(out(r), /the extractor exited with status 7/);
  });
  await t.test("removing an owned rule's tag fails rule tags", (t) => {
    const g = layerRepo(t);
    g.put("CONVENTIONS.md", fs.readFileSync(g.at("CONVENTIONS.md"), "utf8").replace(" [unchecked: judged in review]", ""));
    g.commit("drop tag");
    const r = g.run(["--fast"]);
    assert.equal(r.status, 1);
    assert.match(out(r), /-- rule tags: FAILED/);
    assert.match(out(r), /CONVENTIONS\.md:5: end the rule/);
  });
});

test("layer policy outcomes", async (t) => {
  const fails = (name, opts, edit, why) => t.test(`fails: ${name}`, (t) => {
    const g = layerRepo(t, opts);
    if (edit) { edit(g); g.commit("edit"); }
    const r = g.run(["--fast"]);
    assert.equal(r.status, 1);
    assert.match(out(r), why);
  });
  const passes = (name, opts, edit) => t.test(`passes: ${name}`, (t) => {
    const g = layerRepo(t, opts);
    if (edit) { edit(g); g.commit("edit"); }
    const r = g.run(["--fast"]);
    assert.equal(r.status, 0, out(r));
  });
  await fails("unclassified internal file", {}, (g) => g.put("src/util/u.js", 'import { x } from "../domain/model.js";\n'), /src\/util\/u\.js belongs to no layer/);
  await fails("ambiguous internal file", { policy: LAYER_POLICY + "layer\tall\tsrc/*\n" }, undefined, /matches more than one layer/);
  await fails("(m) unclassified file importing only an external package", {}, (g) => g.put("src/unowned/client.js", 'import k from "kafka";\n'), /src\/unowned\/client\.js belongs to no layer/);
  await passes("an external import from a classified file", {}, (g) => g.put("src/http/client.js", 'import k from "kafka";\n'));
  await fails("(m) malformed policy row", { policy: LAYER_POLICY + "layer\tbroken\n" }, undefined, /not a layer, allow, debt or empty-ok row/);
  await fails("(m) unknown layer in allow", { policy: LAYER_POLICY + "allow\thttp\tnowhere\n" }, undefined, /allow names an unknown layer/);
  await fails("(m) external-only output without empty-ok", { files: { "src/http/handler.js": 'import k from "kafka";\n' } }, undefined, /no dependency between internal files/);
  const silent = (g) => g.put("scripts/edges.sh", "#!/bin/bash\n");
  await fails("(m) an allow row naming an unknown layer is reported even with no edges", { policy: LAYER_POLICY + "empty-ok\nallow\thttp\tnowhere\n" }, silent, /allow names an unknown layer/);
  await fails("an empty extractor run without empty-ok", {}, silent, /no dependency between internal files/);
  await passes("an empty extractor run with empty-ok", { policy: LAYER_POLICY + "empty-ok\n" }, silent);
  await fails("a tab-only extractor record", { policy: LAYER_POLICY + "empty-ok\n" }, (g) => g.put("scripts/edges.sh", "#!/bin/bash\nprintf '\\t\\n'\n"), /neither ext:<name> nor a canonical repository path/);
  await fails("a nameless ext: endpoint", { policy: LAYER_POLICY + "empty-ok\n" }, (g) => g.put("scripts/edges.sh", "#!/bin/bash\nprintf 'src/http/handler.js\\text:\\n'\n"), /neither ext:<name> nor a canonical repository path/);
  await fails("a control byte in an extractor endpoint", {}, (g) => g.put("scripts/edges.sh", "#!/bin/bash\nprintf 'src/domain/a\\tsrc/http/b\\034src/http/z\\n'\n"), /neither ext:<name> nor a canonical repository path/);
  await fails("a control byte in a debt row", { policy: LAYER_POLICY + "debt\tsrc/domain/a\x1csrc/http/b\tsrc/http/z\n" }, undefined, /not a layer, allow, debt or empty-ok row/);
  await fails("a production file with no dependencies outside every layer", {}, (g) => g.put("src/other/x.js", "export const z = 1;\n"), /src\/other\/x\.js belongs to no layer/);
  await passes("a production file with no dependencies inside a layer", {}, (g) => g.put("src/domain/y.js", "export const y = 1;\n"));
  await fails("a declared external name", {}, (g) => g.put("scripts/edges.sh", EDGES + "printf 'file\\text:kafka\\n'\n"), /extractor line \d+: "ext:kafka" is not a canonical repository path/);
  await fails("a truncated edge, a bare path, beside valid edges", {}, (g) => g.put("scripts/edges.sh", EDGES + "printf 'src/domain/model.js\\n'\n"), /extractor line \d+ is not from<TAB>to: src\/domain\/model\.js/);
  await fails("a NUL byte in the extractor output", {}, (g) => g.put("scripts/edges.sh", "#!/bin/bash\nprintf 'src/http/handler.js\\tsrc/domain/model.js\\000\\textra\\n'\n"), /holds a NUL byte/);
  await fails("a DEL byte in an extractor endpoint", {}, (g) => g.put("scripts/edges.sh", "#!/bin/bash\nprintf 'src/http/handler.js\\tsrc/domain/model.js\\177\\n'\n"), /neither ext:<name> nor a canonical repository path/);
  await fails("an equivalence-class glob, even with no edges", { policy: "layer\tdomain\tsrc/[[=d=]]omain/*\nlayer\thttp\tsrc/http/*\nempty-ok\n" }, silent, /globs take only/);
  await fails("a control byte in a layer name", { policy: LAYER_POLICY + "layer\ta\x1cb\tsrc/x/*\n" }, undefined, /not a layer, allow, debt or empty-ok row/);
  await fails("a control byte in an allow field", { policy: LAYER_POLICY + "allow\thttp\tdomain\x1cx\n" }, undefined, /not a layer, allow, debt or empty-ok row/);
  await fails("an empty negated class, even with no edges", { policy: "layer\tdomain\tsrc/[!]/*\nlayer\thttp\tsrc/http/*\nempty-ok\n" }, silent, /globs take only/);
  await fails("a glob with a character class name", { policy: "layer\tdomain\tsrc/[[:alpha:]]omain/*\nlayer\thttp\tsrc/http/*\nallow\thttp\tdomain\n" }, undefined, /globs take only/);
  await fails("a glob with an escape", { policy: "layer\tdomain\tsrc/domain/\\*\nlayer\thttp\tsrc/http/*\nallow\thttp\tdomain\n" }, undefined, /globs take only/);
  await fails("a duplicated debt row", { policy: LAYER_POLICY + "debt\tsrc/domain/model.js\tsrc/http/handler.js\ndebt\tsrc/domain/model.js\tsrc/http/handler.js\n", files: { "src/domain/model.js": 'import { h } from "../http/handler.js";\n' } }, undefined, /repeats the debt row/);
  await fails("a noncanonical debt row", { policy: LAYER_POLICY + "debt\t./src/domain/model.js\tsrc/http/handler.js\n" }, undefined, /not a layer, allow, debt or empty-ok row/);
  await fails("an empty glob member", { policy: "layer\tdomain\tsrc/domain/*,\nlayer\thttp\tsrc/http/*\nallow\thttp\tdomain\n" }, undefined, /not a layer, allow, debt or empty-ok row/);
  await passes("a bracket glob classifies its files", { policy: "layer\tdomain\tsrc/[d]omain/*\nlayer\thttp\tsrc/http/*\nallow\thttp\tdomain\n" });
  await passes("(m) zero internal edges with empty-ok", { policy: LAYER_POLICY + "empty-ok\n", files: { "src/http/handler.js": 'import k from "kafka";\n' } });
  await t.test("(m) malformed extractor output fails", (t) => {
    const g = layerRepo(t);
    g.put("scripts/edges.sh", "#!/bin/bash\nprintf 'src/a.js\\tsrc/b.js\\tsrc/c.js\\n'\n");
    g.commit("bad extractor");
    const r = g.run(["--fast"]);
    assert.equal(r.status, 1);
    assert.match(out(r), /extractor line 1 is not from<TAB>to/);
  });
  await t.test("(w) a noncanonical endpoint fails by line; a real ../ import is resolved and checked", (t) => {
    const g = layerRepo(t);
    g.put("scripts/edges.sh", "#!/bin/bash\nprintf 'src/http/handler.js\\tsrc/http/../domain/model.js\\n'\n");
    g.commit("noncanonical");
    const r = g.run(["--fast"]);
    assert.equal(r.status, 1);
    assert.match(out(r), /src\/http\/\.\.\/domain\/model\.js/);
    const real = layerRepo(t);
    real.put("src/domain/deep/a.js", 'import { h } from "../../http/handler.js";\n');
    real.put("scripts/check-data/layers.tsv", "layer\tdomain\tsrc/domain/*\nlayer\thttp\tsrc/http/*\nallow\thttp\tdomain\n");
    real.commit("deep forbidden");
    const deep = real.run(["--fast"]);
    assert.equal(deep.status, 1);
    assert.match(out(deep), /src\/domain\/deep\/a\.js \(domain\) depends on src\/http\/handler\.js \(http\)/);
  });
});

test("layer debt only shrinks", async (t) => {
  const forbidden = 'import { h } from "../http/handler.js";\nexport const x = 1;\n';
  const debt = "debt\tsrc/domain/model.js\tsrc/http/handler.js\n";
  await t.test("(r) a debt row adopted with the policy passes", (t) => {
    const g = layerRepo(t, { policy: LAYER_POLICY + debt, files: { "src/domain/model.js": forbidden } });
    const r = g.run(["--fast"]);
    assert.equal(r.status, 0, out(r));
  });
  await t.test("(r) a debt row for a vanished edge fails", (t) => {
    const g = layerRepo(t, { policy: LAYER_POLICY + debt });
    const r = g.run(["--fast"]);
    assert.equal(r.status, 1);
    assert.match(out(r), /is resolved \(gone or now allowed\); delete the row/);
  });
  await t.test("(y) a debt row for an edge the policy now allows fails until deleted", (t) => {
    const g = layerRepo(t, { policy: LAYER_POLICY + debt, files: { "src/domain/model.js": forbidden } });
    g.put("scripts/check-data/layers.tsv", LAYER_POLICY + "allow\tdomain\thttp\n" + debt);
    g.commit("allow it");
    const stale = g.run(["--fast"]);
    assert.equal(stale.status, 1);
    assert.match(out(stale), /is resolved \(gone or now allowed\); delete the row/);
    g.put("scripts/check-data/layers.tsv", LAYER_POLICY + "allow\tdomain\thttp\n");
    g.commit("drop debt");
    const r = g.run(["--fast"]);
    assert.equal(r.status, 0, out(r));
  });
  await t.test("(u) a new forbidden import with a matching debt row on a branch fails", (t) => {
    const g = layerRepo(t);
    g.git("checkout", "-q", "-b", "feat");
    g.put("src/domain/model.js", forbidden);
    g.put("scripts/check-data/layers.tsv", LAYER_POLICY + debt);
    g.commit("sneak debt");
    const r = g.run(["--fast"]);
    assert.equal(r.status, 1);
    assert.match(out(r), /debt grew/);
  });
});

function runLayers(g, extra = {}) {
  return spawnSync(BASH, [g.at("scripts/check-layers.sh"), "--doc", "ARCHITECTURE.md", "--", "bash", "scripts/edges.sh"], {
    cwd: g.root, env: vars(extra), encoding: "utf8",
  });
}

test("layer debt grown in a commit on main fails in the gate and in the helper", (t) => {
  const g = layerRepo(t);
  g.put("src/domain/model.js", 'import { h } from "../http/handler.js";\nexport const x = 1;\n');
  g.put("scripts/check-data/layers.tsv", LAYER_POLICY + "debt\tsrc/domain/model.js\tsrc/http/handler.js\n");
  g.commit("sneak debt on main");
  const r = g.run(["--fast"]);
  assert.equal(r.status, 1);
  assert.match(out(r), /debt grew/);
  const alone = runLayers(g);
  assert.equal(alone.status, 1);
  assert.match(out(alone), /debt grew/);
});

test("check-layers.sh resolves the base itself beside a repository's own gate", (t) => {
  const g = layerRepo(t);
  g.put("scripts/check.sh", "#!/bin/bash\nexec bash scripts/check-layers.sh --doc ARCHITECTURE.md -- bash scripts/edges.sh\n");
  g.put("src/domain/model.js", 'import { h } from "../http/handler.js";\nexport const x = 1;\n');
  g.put("scripts/check-data/layers.tsv", LAYER_POLICY + "debt\tsrc/domain/model.js\tsrc/http/handler.js\n");
  g.commit("own gate, sneak debt");
  const r = spawnSync(BASH, [g.at("scripts/check.sh")], { cwd: g.root, env: vars(), encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 1);
  assert.match(out(r), /debt grew/);
});

test("check-layers.sh run alone honors a CHECK_BASE set by check-config.sh", (t) => {
  const debt = "debt\tsrc/domain/model.js\tsrc/http/handler.js\n";
  const g = layerRepo(t, { policy: LAYER_POLICY + debt, files: { "src/domain/model.js": 'import { h } from "../http/handler.js";\nexport const x = 1;\n' } });
  g.git("checkout", "-q", "-b", "feat");
  g.put("src/domain/model.js", "export const x = 1;\n");
  g.put("scripts/check-data/layers.tsv", LAYER_POLICY);
  g.commit("pay the debt");
  const paid = g.git("rev-parse", "HEAD");
  g.put("src/domain/model.js", 'import { h } from "../http/handler.js";\nexport const x = 1;\n');
  g.put("scripts/check-data/layers.tsv", LAYER_POLICY + debt);
  g.put("scripts/check-config.sh", `CHECK_BASE=${paid}\n${LAYERS_CONFIG}`);
  g.commit("bring it back");
  for (const extra of [{}, { CHECK_BASE: "HEAD" }]) {
    const alone = runLayers(g, extra);
    assert.equal(alone.status, 1, out(alone));
    assert.match(out(alone), /debt grew/);
    assert.match(out(g.run(["--fast"], extra)), /debt grew/);
  }
});

test("check-layers.sh run alone stops on a failing configuration", (t) => {
  const g = layerRepo(t);
  g.put("scripts/check-config.sh", "return 7\n");
  const alone = runLayers(g);
  assert.equal(alone.status, 7, out(alone));
});

test("the base resolver is the same text in check.sh and check-layers.sh", () => {
  const block = (url) => {
    const text = fs.readFileSync(url, "utf8");
    const start = text.indexOf("# True when HEAD is detached");
    const end = text.indexOf("# End of the base resolver");
    assert.ok(start >= 0 && end > start, url.pathname);
    return text.slice(start, end);
  };
  assert.equal(block(layersAsset), block(gateAsset));
});

test("an unresolved base in the layer check shows why", (t) => {
  const g = layerRepo(t);
  g.put("a.txt", "a\n");
  g.commit("second");
  const clone = fs.mkdtempSync(path.join(tmpdir(), "gate-shallow-"));
  t.after(() => fs.rmSync(clone, { recursive: true, force: true }));
  const c = spawnSync("git", ["clone", "-q", "--depth", "1", `file://${g.root}`, clone], { env: vars(), encoding: "utf8" });
  assert.equal(c.status, 0, c.stderr);
  const r = spawnSync(BASH, [path.join(clone, "scripts/check.sh")], { cwd: clone, env: vars(), encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(out(r), /check-layers: .*fetch more history/);
});

test("layer debt: first adoption against a base without the policy", (t) => {
  const g = layerRepo(t, { policy: null });
  g.git("checkout", "-q", "-b", "feat");
  g.put("src/domain/model.js", 'import { h } from "../http/handler.js";\nexport const x = 1;\n');
  g.put("scripts/check-data/layers.tsv", LAYER_POLICY + "debt\tsrc/domain/model.js\tsrc/http/handler.js\n");
  g.commit("adopt with debt");
  const r = g.run(["--fast"]);
  assert.equal(r.status, 0, out(r));
});

test("check-layers.sh keeps a --doc path with a backslash literal", (t) => {
  const g = layerRepo(t);
  g.put("src/domain/model.js", 'import { h } from "../http/handler.js";\n');
  g.commit("forbidden");
  const doc = "docs\\tarch.md";
  const r = spawnSync(BASH, [g.at("scripts/check-layers.sh"), "--doc", doc, "--", "bash", "scripts/edges.sh"], { cwd: g.root, env: vars(), encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.ok(out(r).includes("described in " + doc), out(r));
});

test("check-layers.sh stops when it cannot create a temporary directory", (t) => {
  const g = layerRepo(t);
  const bin = path.join(g.root, "fake-bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "mktemp"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const r = spawnSync(BASH, [g.at("scripts/check-layers.sh"), "--doc", "ARCHITECTURE.md", "--", "true"], { cwd: g.root, env: vars({ PATH: `${bin}:${vars().PATH}` }), encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(out(r), /cannot create a temporary directory/);
});

test("check-layers.sh rejects a missing --doc value instead of looping", (t) => {
  const g = layerRepo(t);
  const r = spawnSync(BASH, [g.at("scripts/check-layers.sh"), "--doc"], { cwd: g.root, env: vars(), encoding: "utf8", timeout: 10000 });
  assert.equal(r.status, 2);
});
