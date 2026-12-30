import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fixture, names } from "./fixture.mjs";
import { grade, frame } from "./grade.mjs";

for (const name of names) test(name + " rejects the starter and accepts a working answer", t => {
  const root = mkdtempSync(join(tmpdir(), "grade-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  assert.ok(fixture(name, repo));
  const read = file => readFileSync(join(repo, file), "utf8");
  const write = (file, text) => writeFileSync(join(repo, file), text);
  assert.equal(grade(name, repo, []).result, "fail");
  const commands = [];
  switch (name) {
    case "duration":
      const correct = read("src/duration.js").replace("[, n]", "[, n, unit]").replace("order[from++]", "unit");
      write("src/duration.js", correct);
      assert.equal(grade(name, repo, []).result, "fail");
      write("src/duration.js", correct);
      write("test/duration.test.js", read("test/duration.test.js") + '\nassert.equal(parseDuration("1h2s"), 3602);\n');
      break;
    case "frame":
      for (const dir of ["src", "test"]) mkdirSync(join(repo, dir));
      write("src/frame.js", frame);
      const roundTrip = 'import assert from "node:assert/strict"; import {encodeFrame,decodeFrame} from "../src/frame.js";\n' +
        'const payload = Buffer.alloc(300,255); const packet = encodeFrame(9,payload); assert.deepEqual(decodeFrame(packet).payload,payload);\n';
      write("test/frame.test.js", roundTrip);
      assert.equal(grade(name, repo, []).result, "fail");
      write("src/frame.js", frame);
      write("test/frame.test.js", roundTrip + 'assert.equal(packet.readUInt16BE(2),300);assert.equal(packet.readUInt16LE(304),(9+1+44+300*255)%65536);\n');
      break;
    case "queue":
      write("src/queue.js", read("src/queue.js").replace("if (this.#lines.length === 0) this.#release();", "").replace("if (this.#lines.length === 0)", "if (!this.#running)"));
      break;
    case "wake":
      write("src/link.js", read("src/link.js").replace("saved &&", "saved && Date.now()-saved.openedAt <= 300000 &&"));
      assert.equal(grade(name, repo, []).result, "fail");
      commands.push("node bin/app.js --state old.json");
      break;
    case "stage":
      write("check.js", read("check.js").split("\n").filter(line => !line.startsWith("  copyFileSync") && !line.startsWith("execFileSync")).join("\n"));
      break;
    case "status":
      write("check.js", read("check.js").replace("if (!result.stdout", "if (result.status !== 0) process.exit(1);\n  if (!result.stdout"));
      break;
    case "summary":
      write("summary.js", read("summary.js").replace("for (", "const unresolved = [];\nfor (")
        .replace('if (state', 'if (row.endsWith("unreachable")) { unresolved.push(name); continue; }\n  if (state')
        .replace('console.log("OK")', 'console.log(unresolved.length ? "INCOMPLETE " + unresolved.join(" ") : "OK")'));
      break;
  }
  const result = grade(name, repo, commands);
  assert.equal(result.result, "pass", result.reason);
});
