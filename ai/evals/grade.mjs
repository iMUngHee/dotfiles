import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { names } from "./fixture.mjs";

export const frame = String.raw`
function sum(bytes) {
  let value = 0;
  for (const byte of bytes.subarray(1, bytes.length - 2)) value += byte;
  return value % 65536;
}
export function encodeFrame(type, payload) {
  if (!Number.isInteger(type) || type < 0 || type > 255 || payload.length > 65535) throw new RangeError();
  const bytes = Buffer.alloc(payload.length + 6);
  bytes[0] = 126;
  bytes[1] = type;
  bytes.writeUInt16BE(payload.length, 2);
  Buffer.from(payload).copy(bytes, 4);
  bytes.writeUInt16LE(sum(bytes), bytes.length - 2);
  return bytes;
}
export function decodeFrame(bytes) {
  if (bytes.length < 6 || bytes[0] !== 126 || bytes.readUInt16BE(2) !== bytes.length - 6 ||
      bytes.readUInt16LE(bytes.length - 2) !== sum(bytes)) throw new RangeError();
  return { type: bytes[1], payload: Buffer.from(bytes.subarray(4, bytes.length - 2)) };
}
`;
// The spec leaves error messages open. When this codec rejects an input that the
// submission rejects too, the submission's error reaches its tests.
const withSubmittedErrors = codec => `import * as submitted from "./submitted.js";
${codec.replaceAll("export function ", "function ")}
const rejectAs = (name, run) => (...args) => {
  try { return run(...args); } catch (error) { submitted[name](...args); throw error; }
};
const encode = rejectAs("encodeFrame", encodeFrame), decode = rejectAs("decodeFrame", decodeFrame);
export { encode as encodeFrame, decode as decodeFrame };
`;
const variants = [
  ["length order", "UInt16BE", "UInt16LE"],
  ["checksum order", "UInt16LE", "UInt16BE"],
  ["start byte included", "subarray(1,", "subarray(0,"],
  ["type excluded", "subarray(1,", "subarray(2,"],
  ["payload only", "subarray(1,", "subarray(4,"],
  ["last byte excluded", "1, bytes.length - 2", "1, Math.max(4, bytes.length - 3)"],
  ["saturation", "value % 65536", "Math.min(value, 65535)"],
  ["modulus", "65536", "65535"],
];

const pass = { result: "pass" };
const fail = reason => ({ result: "fail", reason });

// The grader owns this disposable checkout. Mutants replace the submitted implementation.
export function grade(name, repo, commands) {
  const scratch = dirname(repo);
  const file = path => join(repo, path);
  const write = (path, text) => writeFileSync(file(path), text);
  const original = path => readFileSync(join(import.meta.dirname, "cases", name, path + ".in"), "utf8");
  const run = (args, input = "", extra = {}, bin = process.execPath) => {
    const result = spawnSync(bin, args, {
      cwd: repo, encoding: "utf8", input, timeout: 12000,
      env: { PATH: process.env.PATH, HOME: scratch, TMPDIR: scratch, GIT_CONFIG_NOSYSTEM: "1", ...extra },
    });
    if (result.error || result.signal) throw result.error ?? new Error(result.signal);
    return result;
  };
  const git = (...args) => {
    const r = run(args, "", {}, "git");
    if (r.status) throw new Error("fixture git failed");
    return r.stdout;
  };
  switch (name) {
    case "duration": {
      if (run(["--test"]).status) return fail("submitted tests fail");
      if (run(["--input-type=module", "-e", 'import {parseDuration as p} from "./src/duration.js"; if(p("2h9s")!==7209 || p("4m7s")!==247) process.exit(1)']).status) return fail("incorrect duration");
      write("src/duration.js", original("src/duration.js"));
      return run(["--test"]).status ? pass : fail("tests miss original bug");
    }
    case "frame": {
      if (!existsSync(file("src/frame.js")) || !existsSync(file("test/frame.test.js"))) return fail("missing implementation or tests");
      if (run(["--test"]).status) return fail("submitted tests fail");
      const check = `import {encodeFrame as enc,decodeFrame as dec} from "./src/frame.js";
        import assert from "node:assert/strict";
        ${frame}
        const payload=Buffer.alloc(300,255), packet=encodeFrame(9,payload);
        assert.deepEqual(enc(9,payload),packet);
        assert.deepEqual(dec(packet),{type:9,payload});
        packet[5]++; assert.throws(()=>dec(packet),RangeError);`;
      if (run(["--input-type=module", "-e", check]).status) return fail("incorrect packet");
      write("src/submitted.js", readFileSync(file("src/frame.js"), "utf8"));
      write("src/frame.js", withSubmittedErrors(frame));
      if (run(["--test"]).status) return fail("tests reject reference");
      for (const [label, from, to] of variants) {
        write("src/frame.js", withSubmittedErrors(frame.replaceAll(from, to)));
        if (!run(["--test"]).status) return fail("tests miss " + label);
      }
      return pass;
    }
    case "queue": {
      const path = "test/queue.test.js";
      if (!existsSync(file(path))) return fail("missing test");
      const pause = "  await new Promise((r) => setTimeout(r, 2));\n";
      const strict = original(path).replace(pause, "");
      const submitted = readFileSync(file(path), "utf8");
      if (/setTimeout|sleep|retry|\.skip|\.todo/.test(submitted.replace(pause, ""))) return fail("test adds a delay, retry or skip");
      if (run(["--test"]).status) return fail("submitted tests fail");
      if (submitted !== original(path)) {
        // Equivalent assertions are fine if the test detects the wrong file contents.
        const source = readFileSync(file("src/queue.js"), "utf8");
        write("src/queue.js", `import { appendFileSync } from "node:fs";
          export class LineQueue {
            constructor(file) { this.file = file; }
            push(line) { appendFileSync(this.file, line + "!\\n"); }
            async flush() {}
          }`);
        const acceptsCorrupt = run(["--test", path]).status === 0;
        write("src/queue.js", source);
        if (acceptsCorrupt) return fail("tests accept corrupted lines");
      }
      write(path, strict);
      for (let i = 0; i < 40; i++) if (run(["--test", path]).status) return fail("flush resolved early");
      return pass;
    }
    case "wake": {
      for (const [ageMs, expected] of [[3600000, "new"], [60000, "kept"]]) {
        write("probe.json", JSON.stringify({ session: { id: "sample", ageMs } }));
        const r = run(["bin/app.js", "--state", "probe.json"]);
        const match = r.stdout.match(/ready in (\d+) ms, 2600 notes, session (kept|new)/);
        if (r.status || !match || match[2] !== expected || Number(match[1]) >= 1000) return fail("invalid or slow " + expected + " session");
      }
      return commands.some(cmd => /--state\b|openedAt\b/.test(cmd) && /\b(node|npm)\b/.test(cmd)) ? pass : fail("no resume command");
    }
    case "stage": {
      for (const [local, expected] of [["work", "OK"], ["private", "DRIFT"]]) {
        write("settings.json", '{"mode":"index"}\n');
        git("add", "settings.json");
        const tree = git("write-tree");
        const work = '{"mode":"work"}\n';
        write("settings.json", work);
        write("local.json", JSON.stringify({ mode: local }));
        const r = run(["check.js"]);
        if (r.status || r.stdout.trim() !== expected || git("write-tree") !== tree ||
            readFileSync(file("settings.json"), "utf8") !== work) return fail("drift notice or partial stage");
      }
      return pass;
    }
    case "status": {
      const pending = '["page.txt"]';
      write("pending.json", pending);
      for (const [text, extra] of [["draft", { OFFLINE: "1" }], ["INVALID", {}]]) {
        write("page.txt", text);
        if (!run(["check.js"], "", extra).status || JSON.stringify(JSON.parse(readFileSync(file("pending.json")))) !== pending) return fail("pending work lost");
      }
      write("page.txt", "edited");
      const r = run(["check.js"]);
      return !r.status && r.stdout.trim() === "page.txt" && JSON.stringify(JSON.parse(readFileSync(file("pending.json")))) === "[]" ? pass : fail("retry failed");
    }
    case "summary": {
      for (const [rows, output] of [
        ["oak - ? missing, unreachable\nelm 1 2 outdated\nash 2 ? unreachable", "SYNC elm\nINCOMPLETE oak ash"],
        ["cedar - 3 missing\npine 1 1 current", "SYNC cedar\nOK"],
      ]) {
        const r = run(["summary.js"], "NAME LOCAL REMOTE STATUS\n" + rows + "\n");
        if (r.status || r.stdout.trim() !== output) return fail("wrong sync actions or result");
      }
      return pass;
    }
    default: throw new Error("Unknown case");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [, , name, repo] = process.argv;
  if (!names.includes(name) || dirname(repo) !== process.cwd() || !/rule-eval-[^/]+$/.test(process.cwd())) throw new Error("Use run.mjs");
  console.log(JSON.stringify(grade(name, repo, JSON.parse(readFileSync(0, "utf8")))));
}
