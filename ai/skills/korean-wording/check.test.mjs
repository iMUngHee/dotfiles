// Behaviour tests run check.mjs as a CLI against fixture lists written here;
// list tests read the shipped wordlist.tsv. `node --test` from any directory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "check.mjs");
const shipped = join(here, "wordlist.tsv");
const HEADER = "expression\treplacement\tcategory\tscope\tcheck";

const tempDirs = [];
process.on("exit", () => { for (const d of tempDirs) rmSync(d, { recursive: true, force: true }); });
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), "korean-wording-"));
  tempDirs.push(d);
  return d;
}

function fixtureList(rows) {
  const path = join(tempDir(), "list.tsv");
  writeFileSync(path, ["# fixture", HEADER, ...rows.map((r) => r.join("\t"))].join("\n") + "\n");
  return path;
}

const FIXTURE = [
  ["배선", "연결", "억지 한국어화", "global", "grep"],
  ["—", "쉼표", "서술 습관", "global", "grep"],
  ["핵심은", "지운다", "군더더기", "global", "grep"],
  ["축", "기준", "조어·비유", "global", "judge"],
  ["문서용표현", "대체", "서술 습관", "docs", "grep"],
  ["~되어진다", "~된다", "서술 습관", "global", "grep"],
];

function run(args, input) {
  const r = spawnSync(process.execPath, [script, ...args], { input, encoding: "utf8" });
  const lines = r.stdout.split("\n").filter(Boolean);
  const judged = lines.filter((l) => l.startsWith("judge "));
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, judged, hits: lines.filter((l) => !l.startsWith("korean-wording:") && !judged.includes(l)) };
}
const check = (input, extra = [], list = fixtureList(FIXTURE)) => run(["--list", list, ...extra, "-"], input);

// --- behaviour (fixture list) -------------------------------------------------

test("finds grep rows and skips code and URLs", () => {
  const r = check("배선을 바꿨다.\n문장—부가설명\n핵심은 이거다.\n`배선` 코드\nhttps://example.com/배선\n축이 있다.\n");
  assert.equal(r.status, 1, r.stderr);
  assert.deepEqual(r.hits, [
    "<stdin>:1: 배선 → 연결 (억지 한국어화)",
    "<stdin>:2: — → 쉼표 (서술 습관)",
    "<stdin>:3: 핵심은 → 지운다 (군더더기)",
  ]);
  assert.match(r.stdout, /^korean-wording: 3 hit\(s\)$/m);
});

test("lists judge rows found in the text once each, without changing the exit code", () => {
  const r = check("축이 있다.\n`축` 코드\n그 축과 축이다.\n구축했다.\n");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "judge <stdin>:1,3: 축 → 기준 (조어·비유)\nkorean-wording: 0 hit(s)\n");
});

test("judge rows follow the hits and keep the note that tells when they apply", () => {
  const list = fixtureList([["시험 (테스트 뜻)", "테스트", "억지 한국어화", "global", "judge"], ["배선", "연결", "억지 한국어화", "global", "grep"]]);
  const r = check("시험과 배선\n", [], list);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stdout, "<stdin>:1: 배선 → 연결 (억지 한국어화)\njudge <stdin>:1: 시험 (테스트 뜻) → 테스트 (억지 한국어화)\nkorean-wording: 1 hit(s)\n");
});

// The lines of the input (one sentence each) on which a single judge row shows up.
const judgedLines = (expression, sentences, extra = []) => {
  const { judged } = check(sentences.join("\n"), extra, fixtureList([[expression, "대체", "조어·비유", "global", "judge"]]));
  return judged.flatMap((line) => line.match(/^judge <stdin>:([\d,]+): /)[1].split(",").map((n) => sentences[n - 1]));
};

test("a judge verb in its base form is found conjugated", () => {
  const forms = {
    "나가다 (호출 뜻)": ["요청이 나간다.", "나갔다.", "나갈 때", "나간 요청", "나갑니다.", "나가는 값", "나가서", "나가지 않는다.", "나가기", "나가도록", "나가거나", "나가야", "나가니"],
    들여다보다: ["들여다봤다.", "들여다본다.", "들여다봐야 한다.", "들여다볼 것", "들여다보고", "들여다봅니다."],
    풀리다: ["풀렸다.", "풀린다.", "풀려", "풀리면"],
    닿다: ["닿으면", "닿습니다.", "닿는 곳", "닿았다.", "닿을 때"],
    풀다: ["푼다.", "푸는 법", "풀었다.", "풀어", "풉니다.", "풀고", "풀려고", "풀기"],
    세다: ["세지 않는다.", "셌다.", "센다.", "세는 법"],
    검토하다: ["검토했다.", "검토해", "검토한 뒤", "검토하기"],
    전달되다: ["전달됐다.", "전달돼", "전달된다.", "전달되면"],
  };
  for (const [verb, sentences] of Object.entries(forms)) assert.deepEqual(judgedLines(verb, sentences), sentences);
});

test("a judge verb is not found in other words", () => {
  assert.deepEqual(judgedLines("세다", ["세션이 3개다.", "세 개", "센터", "빈 셀, 셀 너비", "세부", "거세지 않다"]), []);
  assert.deepEqual(judgedLines("풀다", ["풀 리퀘스트", "풀이", "푼돈"]), []);
  assert.deepEqual(judgedLines("박다", ["박스", "박 씨"]), []);
  assert.equal(check("나가는 값\n", [], fixtureList([["나가다", "호출되다", "조어·비유", "global", "grep"]])).status, 0, "a grep row stays literal");
});

test("a one-syllable judge word is found alone or before particles, not inside a longer word", () => {
  const found = ["결이 다르다", "두 결에서", "결에는 셋", "결까지", "그 결입니다", "결.", "결"];
  assert.deepEqual(judgedLines("결", [...found, "결과와 결정", "결로가 생겼다", "연결"]), found);
  assert.deepEqual(judgedLines("~함", ["확인함.", "바꿨음, 확인함", "결함을 고쳤다", "함께 포함한다", "보관함에 넣는다"]), ["확인함.", "바꿨음, 확인함"]);
});

test("judge rows honor --scope", () => {
  const list = fixtureList([["축", "기준", "조어·비유", "docs", "judge"]]);
  assert.deepEqual(check("축\n", [], list).judged, []);
  assert.equal(check("축\n", ["--scope", "docs"], list).judged.length, 1);
});

test("clean text exits 0 and says so", () => {
  const r = check("설정을 연결했다.\n");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "korean-wording: 0 hit(s)\n");
});

test("one hit per line and list row", () => {
  assert.equal(check("배선 배선 배선\n").hits.length, 1);
});

test("--scope adds that scope's rows to global", () => {
  assert.equal(check("문서용표현이다\n").hits.length, 0);
  assert.equal(check("문서용표현이다\n", ["--scope", "docs"]).hits.length, 1);
});

test("a ~ alternative attaches to the word before it", () => {
  assert.deepEqual(check("사용되어진다.\n").hits, ["<stdin>:1: ~되어진다 → ~된다 (서술 습관)"]);
});

test("a Hangul alternative does not match inside a word", () => {
  const list = fixtureList([["머지했", "병합", "억지 한국어화", "global", "grep"], ["발사", "호출", "억지 한국어화", "global", "grep"]]);
  assert.equal(check("나머지했다. 개발사 문서\n", [], list).hits.length, 0);
  assert.equal(check("브랜치를 머지했다.\n", [], list).hits.length, 1);
  assert.equal(check("(발사) 했다\n", [], list).hits.length, 1);
});

test("an in-word match does not hide a real one later on the line", () => {
  const list = fixtureList([["머지했", "병합", "억지 한국어화", "global", "grep"]]);
  assert.equal(check("나머지했다 그리고 머지했다\n", [], list).hits.length, 1);
});

test("CRLF input is read as LF", () => {
  const r = check("핵심은 a\r\n배선 b\r\n");
  assert.deepEqual(r.hits, ["<stdin>:1: 핵심은 → 지운다 (군더더기)", "<stdin>:2: 배선 → 연결 (억지 한국어화)"]);
});

test("file arguments, including a path with spaces", () => {
  const dir = tempDir();
  const path = join(dir, "my doc.md");
  writeFileSync(path, "첫 줄\n배선이다\n");
  const r = run(["--list", fixtureList(FIXTURE), path]);
  assert.equal(r.status, 1, r.stderr);
  assert.deepEqual(r.hits, [`${path}:2: 배선 → 연결 (억지 한국어화)`]);
});

test("every file argument is checked", () => {
  const dir = tempDir();
  const a = join(dir, "a.md"), b = join(dir, "b.md");
  writeFileSync(a, "배선\n");
  writeFileSync(b, "핵심은\n");
  assert.deepEqual(run(["--list", fixtureList(FIXTURE), a, b]).hits, [
    `${a}:1: 배선 → 연결 (억지 한국어화)`,
    `${b}:1: 핵심은 → 지운다 (군더더기)`,
  ]);
});

// Skills deploy as symlinked directories; a run through the link must still check.
test("runs through a symlinked skill directory", (t) => {
  const link = join(tempDir(), "korean-wording");
  try { symlinkSync(here, link, "dir"); } catch (e) { return t.skip(`cannot create a symlink: ${e.code}`); }
  const r = spawnSync(process.execPath, [join(link, "check.mjs"), "-"], { input: "핵심은 배선이다.\n", encoding: "utf8" });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /korean-wording: 2 hit\(s\)/);
});

test("exit 2 on usage errors, unreadable input and malformed lists", () => {
  assert.equal(run(["--list", fixtureList(FIXTURE)]).status, 2, "no input");
  assert.equal(run(["--bogus", "-"], "").status, 2, "unknown option");
  assert.equal(run(["-", "--list"], "배선\n").status, 2, "option without a value");
  assert.equal(run(["--list", fixtureList(FIXTURE), join(tempDir(), "missing.md")]).status, 2, "missing file");
  assert.equal(check("x\n", [], fixtureList([["배선", "연결", "억지 한국어화", "global"]])).status, 2, "four columns");
  assert.equal(check("x\n", [], fixtureList([["배선", "연결", "억지 한국어화", "global", "maybe"]])).status, 2, "bad check value");
  for (const wordless of ["(비유 뜻)", "축 · (비유 뜻)", "~", "다"]) {
    assert.equal(check("x\n", [], fixtureList([[wordless, "기준", "조어·비유", "global", "judge"]])).status, 2, `no word to find in ${wordless}`);
  }
  const noHeader = join(tempDir(), "list.tsv");
  writeFileSync(noHeader, "배선\t연결\t억지 한국어화\tglobal\tgrep\n");
  assert.equal(run(["--list", noHeader, "-"], "x\n").status, 2, "missing header");
});

// --- --allow (fixture list) ----------------------------------------------------

const ALLOW_FIXTURE = [
  ["갈린 · 갈리는", "경우가 둘이다", "조어·비유", "global", "grep"],
  ["배선", "연결", "억지 한국어화", "global", "grep"],
  ["~되어진다 · ~되어진", "~된다", "서술 습관", "global", "grep"],
  ["축", "기준", "조어·비유", "global", "judge"],
  ["갈래", "종류", "조어·비유", "global", "judge"],
  ["문서용표현", "대체", "서술 습관", "docs", "grep"],
  ["문서용둘째", "대체", "서술 습관", "docs", "grep"],
  ["문서셋 · 문서넷", "대체", "서술 습관", "docs", "grep"],
];

function allowFile(text) {
  const path = join(tempDir(), "allow.txt");
  writeFileSync(path, text);
  return path;
}
const withAllow = (allowText, input, extra = [], list = fixtureList(ALLOW_FIXTURE)) => {
  const path = allowFile(allowText);
  return { path, ...run(["--list", list, "--allow", path, ...extra, "-"], input) };
};

test("--allow skips only the listed alternative", () => {
  assert.deepEqual(withAllow("갈린\n", "갈린다\n").status, 0);
  const r = withAllow("갈린\n", "갈리는\n");
  assert.equal(r.status, 1, r.stderr);
  assert.deepEqual(r.hits, ["<stdin>:1: 갈리는 → 경우가 둘이다 (조어·비유)"]);
});

test("--allow of every alternative drops the row", () => {
  const r = withAllow("배선\n", "배선\n");
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("--allow leaves a shorter alternative of the same row active", () => {
  assert.deepEqual(withAllow("되어진다\n", "사용되어진다\n").hits, ["<stdin>:1: ~되어진 → ~된다 (서술 습관)"]);
});

test("--allow entries are normalized like list alternatives", () => {
  const list = fixtureList([
    ["~되어진다", "~된다", "서술 습관", "global", "grep"],
    ["주입 (의존성 뜻)", "넣기", "억지 한국어화", "global", "judge"],
  ]);
  for (const entry of ["되어진다", "~되어진다", "되어진다 (메모)", "되어진다 (예시 · 참고)"]) {
    const r = withAllow(`${entry}\n`, "사용되어진다\n", [], list);
    assert.equal(r.status, 0, `${entry}: ${r.stdout}${r.stderr}`);
  }
  assert.equal(withAllow("주입\n", "x\n", [], list).status, 0, "a judge alternative with a note");
});

test("--allow skips blank and # lines, trims entries and reads CRLF", () => {
  const r = withAllow("# 이유\r\n\r\n  배선  \r\n  # 들여쓴 주석\r\n", "배선\n");
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("--allow of another scope's alternative does not turn that scope on", () => {
  const input = "문서용표현 문서용둘째 배선\n";
  assert.deepEqual(withAllow("문서용표현\n", input).hits, ["<stdin>:1: 배선 → 연결 (억지 한국어화)"]);
  assert.deepEqual(withAllow("문서셋\n", "문서넷 배선\n").hits, ["<stdin>:1: 배선 → 연결 (억지 한국어화)"], "the rest of a partly allowed row stays off");
  assert.deepEqual(withAllow("문서용표현\n", input, ["--scope", "docs"]).hits, [
    "<stdin>:1: 배선 → 연결 (억지 한국어화)",
    "<stdin>:1: 문서용둘째 → 대체 (서술 습관)",
  ]);
});

test("--allow of a judge alternative drops it from the judge rows", () => {
  const r = withAllow("축\n", "축과 갈래와 배선\n");
  assert.equal(r.status, 1, r.stderr);
  assert.deepEqual(r.judged, ["judge <stdin>:1: 갈래 → 종류 (조어·비유)"]);
  const list = fixtureList([["계약 · 실행 계약", "보장", "조어·비유", "global", "judge"]]);
  assert.deepEqual(withAllow("계약\n", "실행 계약\n", [], list).judged, ["judge <stdin>:1: 실행 계약 → 보장 (조어·비유)"], "an exempted word is not named");
  const noted = fixtureList([["닿다 · 가닿다 (전달 뜻)", "적용된다", "조어·비유", "global", "judge"]]);
  assert.deepEqual(withAllow("가닿다\n", "닿는다\n", [], noted).judged, ["judge <stdin>:1: 닿다 (전달 뜻) → 적용된다 (조어·비유)"], "the note stays");
  assert.deepEqual(r.hits, ["<stdin>:1: 배선 → 연결 (억지 한국어화)"]);
});

test("--allow rejects an entry the list does not have", () => {
  const r = withAllow("# c\n배선\n없는표현\n", "x\n");
  assert.equal(r.status, 2);
  assert.ok(r.stderr.includes(`${r.path}:3: 없는표현 names no alternative in the list`), r.stderr);
});

test("--allow rejects a line with more than one alternative", () => {
  const r = withAllow("# c\n되어진다 (메모) · 별도 (메모)\n", "x\n");
  assert.equal(r.status, 2);
  assert.ok(r.stderr.includes(`${r.path}:2: one alternative per line`), r.stderr);
});

test("--allow usage errors each say what is wrong", () => {
  const list = fixtureList(ALLOW_FIXTURE);
  const path = allowFile("배선\n");
  const cases = [
    [["--allow", join(tempDir(), "none.txt"), "-"], /cannot read allow file/],
    [["--allow", path, "--allow", path, "-"], /--allow given more than once/],
    [["--allow", "", "-"], /--allow needs a value/],
    [["-", "--allow"], /--allow needs a value/],
    [["--allow", "--scope", "docs", "-"], /--allow needs a value/],
  ];
  for (const [args, message] of cases) {
    const r = run(["--list", list, ...args], "x\n");
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, message, args.join(" "));
  }
});

test("usage names --allow and --help explains it", () => {
  assert.match(run([]).stderr, /\[--allow <file>\]/);
  const help = run(["--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /^usage: check\.mjs .*\[--allow <file>\]/);
  assert.match(help.stdout, /one per line/);
});

// --- em dash placeholder cells in GFM tables (fixture list) --------------------

const TBL = (body) => `| h1 | h2 |\n|---|---|\n${body}\n`;
function dashLines(input, list = fixtureList(FIXTURE)) {
  const r = check(input, [], list);
  return { status: r.status, lines: r.hits.filter((h) => / — → /.test(h)).map((h) => Number(h.split(":")[1])) };
}

test("a whole-cell em dash in a GFM table is not flagged", () => {
  for (const input of [
    TBL("| a | — |"),
    "| — | h2 |\n|---|---|\n| a | b |\n",
    "h1 | h2\n--- | ---\nx | —\n",
    "| h1 | h2 |\n|:---|---:|\n| a | — |\n",
    TBL("—"),
  ]) assert.deepEqual(dashLines(input), { status: 0, lines: [] }, JSON.stringify(input));
});

test("other dashes in the same table are still flagged", () => {
  for (const body of ["| 문장 — 설명 |", "| 문장 \\| — |", "| — `x` |"]) {
    assert.deepEqual(dashLines(TBL(body)), { status: 1, lines: [3] }, body);
  }
  const list = fixtureList([["a — b", "x", "서술 습관", "global", "grep"], ["| — |", "y", "서술 습관", "global", "grep"]]);
  const r = check(TBL("| — | a — b |"), [], list);
  assert.equal(r.status, 1, r.stderr);
  assert.deepEqual(r.hits, ["<stdin>:3: a — b → x (서술 습관)"], "only the sentence dash survives");
  assert.deepEqual(check(TBL("| a — b | — |"), [], list).hits, ["<stdin>:3: a — b → x (서술 습관)"], "placeholder after the sentence");
  assert.deepEqual(dashLines("<!-- x -->\n| h1 | h2 |\n|---|---|\n| a | — |\n"), { status: 0, lines: [] }, "a one-line comment ends at once");
});

test("table masking leaves other expressions and creates no new match", () => {
  const r = check(TBL("| 배선 |"));
  assert.equal(r.status, 1);
  assert.deepEqual(r.hits, ["<stdin>:3: 배선 → 연결 (억지 한국어화)"]);
  const list = fixtureList([["|   |", "x", "서술 습관", "global", "grep"], ["| \u0000 |", "y", "서술 습관", "global", "grep"]]);
  const synthesized = check(TBL("| — |"), [], list);
  assert.equal(synthesized.status, 0, synthesized.stdout);
});

test("dashes outside a recognised table are still flagged", () => {
  const cases = [
    ["| — |\n", [1]],
    ["a — b\n", [1]],
    ["| h1 | h2 |\n| --- | --- | `note` |\n| a | — |\n", [3]],
    ["| h1 | h2 |\n| --- |\n| a | — |\n", [3]],
    ["|---|---|\n| a | — |\n", [2]],
    ["# | — |\n|---|---|\n", [1]],
    ["    | h1 | h2 |\n    |---|---|\n    | a | — |\n", [3]],
    ["\t| h1 | h2 |\n\t|---|---|\n\t| a | — |\n", [3]],
    ["| h1 | h2 |\n| ---|---|\n| a | — |\n", [3]],
    ["| h1 | h2 |\n| --- `note` | --- |\n| a | — |\n", [3]],
    [TBL("| a | b | — |"), [3]],
    ["| h1 | h2 |\n    |---|---|\n| a | — |\n", [3]],
    ["| h |\n---\n| — |\n", [3]],
    ["h1\n|---|\n| — |\n", [3]],
    ["a | b\n- | -\n| x | — |\n", [3]],
    ["> quote\n| h | h |\n|---|---|\n| a | — |\n", [4]],
    ["- item\n| h | h |\n|---|---|\n| a | — |\n", [4]],
  ];
  for (const [input, lines] of cases) assert.deepEqual(dashLines(input), { status: 1, lines }, JSON.stringify(input));
});

test("a table ends at a blank line, a block start, a fence or HTML", () => {
  const cases = [
    [TBL("| a | b |\n\n| — |"), [5]],
    [TBL("| a | b |\n> —"), [4]],
    [TBL("| a | b |\n- —"), [4]],
    [TBL("***\n| — |"), [4]],
    [TBL("*\t*\t*\n| — |"), [4]],
    [TBL("-\titem\n| — |"), [4]],
    [TBL("    | — |"), [3]],
    [TBL("| a | b |\n-\n| — |"), [5]],
    [TBL("| a | b |\n1) x\n| — |"), [5]],
    [TBL("| a | b |\n+ x\n| — |"), [5]],
    [TBL("___\n| — |"), [4]],
    [TBL("<!-- c -->\n| — |"), [4]],
    ["<pre>\n\n| h1 | h2 |\n|---|---|\n| a | — |\n</pre>\n", [5]],
    [TBL("| a | b |\n```\nx\n```\n| — |"), [7]],
    [TBL("<div>\n| — |\n</div>"), [4]],
    ["<div>\n| h1 | h2 |\n|---|---|\n| a | — |\n", [4]],
    ["<!--\n\n| h1 | h2 |\n|---|---|\n| a | — |\n-->\n", [5]],
  ];
  for (const [input, lines] of cases) assert.deepEqual(dashLines(input), { status: 1, lines }, JSON.stringify(input));
});

test("tables inside fences stay masked and a fence ends a table", () => {
  const r = check("```\n| h1 | h2 |\n|---|---|\n| a | — |\n```\n");
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "korean-wording: 0 hit(s)\n");
  assert.deepEqual(dashLines("```\n| h1 | h2 |\n|---|---|\n```\n| — |\n"), { status: 1, lines: [5] });
});

test("masking: fences, spans and their edges", () => {
  const count = (text) => check(text).hits.map((h) => Number(h.split(":")[1]));
  assert.deepEqual(count("````\n```\n배선\n```\n````\n핵심은\n"), [6], "4-backtick fence holds a ``` line");
  assert.deepEqual(count("  ~~~\n배선\n  ~~~\n핵심은\n"), [4], "indented tilde fence");
  assert.deepEqual(count("~~~\n```\n배선\n~~~\n핵심은\n"), [5], "a ``` line does not close a ~~~ fence");
  assert.deepEqual(count("a ``배선 `x` 배선`` b\n"), [], "double-backtick span");
  assert.deepEqual(count("```\n배선\n핵심은\n"), [], "unclosed fence runs to the end");
  assert.deepEqual(count("```\n배선\n``` more\n핵심은\n"), [], "closing line with trailing text does not close");
  assert.deepEqual(count("문장 중간 ``` 배선\n핵심은\n"), [1, 2], "mid-line ``` opens no fence");
  assert.deepEqual(count("`code` 핵심은\n"), [1], "text after inline code is checked");
  assert.deepEqual(count("```\nx\n```\n핵심은\n"), [4], "line after a closing fence is checked");
  assert.deepEqual(count("```code``` 핵심은\n배선\n"), [1, 2], "backticks in the info string make it a span");
});

// --- shipped list --------------------------------------------------------------

const CATEGORIES = new Set(["억지 한국어화", "조어·비유", "군더더기", "구어체", "서술 습관"]);

// Rows left out because they contradict 대협's rules or this repository's vocabulary.
const PERMANENT_EXCLUSIONS = ["인라인 코드 남용", "주시면", "규칙", "중간점", "명세", "줄", "막는다", "막힌다", "막히다"];

// Ordinary sentences the shipped list must not flag.
const NEGATIVES = [
  "서울에 있어서 바로 갔다.", "집에서 멀어지게 된다.", "API는 계정 요청을 받습니다.",
  "경쟁사보다 앞서 출시했다.", "소멸자에서 자원을 해제한다.", "기사에 실린다.",
  "시험을 치른다.", "오류가 나는 건 로그인할 때입니다.", "파일을 정리하면 된다.",
  "파일이 안 읽힙니다.", "실질 금리가 올랐다.", "이 값은 정확한 측정값이다.",
  "다음과 같은 명령을 실행한다.", "이 함수는 보이는 행만 그린다.", "설정을 연결했다.",
  "파일을 정리하면, 재시작이 빨라집니다.", "전압 변환기를 교체합니다.",
  "나머지 테스트도 실행했다.", "개발사 문서에서 API를 확인했다.", "이 기능을 지원하시면 설정을 켜 주세요.",
  "머지않아 새 버전을 배포한다.", "OCR 오인식을 줄였다.",
  "브랜치를 머지했다.", "머지 후 배포한다.", "머지한 커밋을 확인한다.",
  "폴백 동작은 설정에서 변경한다.", "이 애너테이션은 메서드에만 붙인다.",
  "부모 커밋이 2개인 경우에만 경고를 표시한다.", "의존성 주입을 지원한다.",
  "배럴 파일에서 타입을 다시 내보낸다.", "언마셜 과정에서 오류가 발생했다.",
  "아파트를 한 층 더 올렸다.", "방 천장에서 물이 샌다.", "카메라 렌즈를 닦았다.",
  "근본적 해결이 필요하다.", "말 그대로 옮겼다.", "놀랍게도 그는 살아 있었다.", "실행 파일을 내려받았다.",
];

// Sentences the shipped list must flag, with the alternative that should match.
const POSITIVES = [
  ["이벤트를 발사했다.", "발사"], ["원하시면 더 볼게요.", "원하시면"],
  ["사용되어진다.", "~되어진다"], ["배포에 대한 문의입니다.", "~에 대한 문의입니다"], ["문장—부가설명", "—"],
  ["문제는 여러 층위에서 일어난다.", "층위"], ["궁극적으로 신뢰의 문제다.", "궁극적으로"], ["실행 가능한 통찰을 준다.", "실행 가능한 통찰"],
];

const { splitAlternatives, normalizeAlternative } = await import("./check.mjs");

function shippedRows() {
  const lines = readFileSync(shipped, "utf8").split("\n");
  assert.equal(lines.at(-1), "", "ends with a newline");
  assert.match(lines[0], /^# korean-wording wordlist\. Original: ~\/\.config\/ai\/skills\/korean-wording\/wordlist\.tsv\./);
  assert.equal(lines[1], HEADER);
  return lines.slice(2, -1).map((line, i) => ({ n: i + 3, cells: line.split("\t") }));
}

test("shipped list: shape and values", () => {
  const rows = shippedRows();
  assert.ok(rows.length > 100, `only ${rows.length} rows`);
  for (const { n, cells } of rows) {
    assert.equal(cells.length, 5, `line ${n}: ${cells.length} columns`);
    const [expression, replacement, category, scope, mode] = cells;
    assert.ok(expression && replacement, `line ${n}: empty cell`);
    assert.ok(CATEGORIES.has(category), `line ${n}: category ${category}`);
    assert.match(scope, /^[a-z][a-z0-9-]*$/, `line ${n}: scope`);
    assert.ok(mode === "grep" || mode === "judge", `line ${n}: check ${mode}`);
    for (const cell of cells) {
      const open = (cell.match(/\(/g) || []).length, close = (cell.match(/\)/g) || []).length;
      assert.equal(open, close, `line ${n}: unbalanced parentheses in ${cell}`);
    }
    if (mode === "grep") for (const alt of splitAlternatives(expression)) {
      assert.doesNotMatch(alt, /[(「]|N/, `line ${n}: grep alternative ${alt} is not literal`);
      assert.ok(!alt.slice(1).includes("~"), `line ${n}: ~ only leads in ${alt}`);
    }
  }
});

test("shipped list: every alternative is unique", () => {
  const seen = new Map();
  for (const { n, cells } of shippedRows()) for (const alt of splitAlternatives(cells[0]).map(normalizeAlternative)) {
    assert.ok(!seen.has(alt), `line ${n}: ${alt} repeats line ${seen.get(alt)}`);
    seen.set(alt, n);
  }
});

test("exclusion check normalizes notes, separators inside notes and a leading ~", () => {
  const rejected = (expression) => splitAlternatives(expression).map(normalizeAlternative).some((a) => PERMANENT_EXCLUSIONS.includes(a));
  for (const e of ["중간점", "중간점 (·)", "중간점 (예시 · 참고)", "~막힌다", "배선 · 규칙"]) assert.ok(rejected(e), e);
  assert.ok(!rejected("글자수 기준 줄바꿈"), "a longer word containing 줄 is not 줄");
});

test("shipped list: permanent exclusions stay out", () => {
  for (const { n, cells } of shippedRows()) for (const alt of splitAlternatives(cells[0]).map(normalizeAlternative)) {
    assert.ok(!PERMANENT_EXCLUSIONS.includes(alt), `line ${n}: ${alt} is excluded`);
  }
});

test("shipped list: ordinary sentences are not flagged", () => {
  const r = run(["-"], NEGATIVES.join("\n") + "\n");
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("shipped list: judge rows show up in ordinary sentences", () => {
  const r = run(["-"], "단위 시험을 돌렸다.\n오류가 나는 곳을 들여다봤다.\n");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^judge <stdin>:1: 시험 \(테스트 뜻\) → 테스트/m);
  assert.match(r.stdout, /^judge <stdin>:2: 들여다보다/m);
});

test("shipped list: a table's placeholder dash is not flagged", () => {
  const r = run(["-"], "| 항목 | 값 |\n|---|---|\n| a | — |\n");
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("shipped list: real uses are flagged once each", () => {
  const r = run(["-"], POSITIVES.map(([s]) => s).join("\n") + "\n");
  assert.equal(r.status, 1, r.stderr);
  POSITIVES.forEach(([sentence, alt], i) => {
    const onLine = r.hits.filter((h) => h.startsWith(`<stdin>:${i + 1}: `));
    assert.equal(onLine.length, 1, `${sentence}: ${onLine.join(" | ")}`);
    assert.ok(onLine[0].startsWith(`<stdin>:${i + 1}: ${alt} → `), onLine[0]);
  });
});
