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
    TMPDIR="$PWD"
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

test("the export command passes a chosen shell and never starts a default browser", () => {
  const command = guide.match(/^BROWSER_EXECUTABLE=.*render\.mjs.*$/m)?.[0];
  assert.ok(command);
  const run = shell => execFileSync("bash", ["-ec", `
    shell=$1
    node() { printf '%s' "$BROWSER_EXECUTABLE"; }
    ${command}
  `, "export", shell], { encoding: "utf8", stdio: "pipe" });
  assert.throws(() => run(""), { status: 1 });
  assert.equal(run("/browser cache/chrome-headless-shell"), "/browser cache/chrome-headless-shell");
});
