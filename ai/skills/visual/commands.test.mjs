import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const guide = readFileSync(join(import.meta.dirname, "SKILL.md"), "utf8");

test("the documented image request passes only the brief to read-only Codex in a fresh directory", t => {
  const command = guide.match(/```sh\n([^`]*codex exec[^`]*)```/)?.[1];
  assert.ok(command);
  const cwd = mkdtempSync(join(tmpdir(), "visual test "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const brief = "A green memory module. $(echo substituted)";
  const output = execFileSync("bash", ["-ec", `
    mktemp() { [[ "$*" == -d ]] && command mktemp -d "$PWD/XXXXXX"; }
    codex() {
      [[ "$#" == 10 && "$*" == "exec --sandbox read-only --ephemeral --skip-git-repo-check -C $dir -o $dir/path -" ]] || return 1
      [[ "$dir" == "$PWD"/* && -d "$dir" && -z "$(ls -A "$dir")" ]] || return 1
      cat > "$dir/path"
    }
    ${command}
  `], { cwd, encoding: "utf8", env: { ...process.env, brief } });
  assert.match(output, /image_gen/);
  assert.equal(output.trim().split("\n").at(-1), brief);
});

test("the documented export requests a sharp new PNG and keeps browser overrides", () => {
  const command = guide.match(/^.*node .*render\.mjs.*$/m)?.[0];
  assert.ok(command);
  const output = execFileSync("bash", ["-ec", `
    node() { printf '%s\\n' "$BROWSER_EXECUTABLE" "\${@:2}"; }
    ${command}
  `], { encoding: "utf8", env: { ...process.env, BROWSER_EXECUTABLE: "/chosen browser" } });
  assert.deepEqual(output.trim().split(/\r?\n/), ["/chosen browser", "scene.html", "figure.png", "--2x", "--next"]);
});
