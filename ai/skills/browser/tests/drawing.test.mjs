import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { keepDrawing } = createRequire(import.meta.url)("../scripts/drawing.js");

// agent-browser's answers, as far as this module asks for them.
function browser(...ids) {
  const tabs = ids.map(targetId => ({ targetId, keep: "throttled" }));
  const page = { hung: [], hasDialog: false, asked: [] };
  const invoke = ([command, action, keep, targetId]) => {
    if (command === "dialog") return { hasDialog: page.hasDialog };
    if (action === "list") return { tabs: tabs.map(tab => ({ ...tab })) };
    page.asked.push(keep + " " + targetId);
    if (page.hung.includes(targetId)) throw new Error("timed out");
    tabs.find(tab => tab.targetId === targetId).keep = keep;
  };
  const drawing = () => tabs.filter(tab => tab.keep === "live").map(tab => tab.targetId);
  return { page, invoke, drawing };
}

test("only a switch changes which tab draws", () => {
  const { page, invoke, drawing } = browser("a", "b");
  const silent = [];
  for (const targetId of ["a", "a", "b", "b"]) keepDrawing(invoke, { targetId }, silent);
  assert.deepEqual(page.asked, ["live a", "live b", "throttled a"]);
  assert.deepEqual(drawing(), ["b"]);
});

test("a tab that does not answer holds up one switch at most", () => {
  const { page, invoke, drawing } = browser("a", "b", "c");
  const silent = [];
  keepDrawing(invoke, { targetId: "a" }, silent);
  page.hung.push("a");
  for (const targetId of ["b", "b", "c", "b"]) keepDrawing(invoke, { targetId }, silent);
  assert.equal(page.asked.filter(call => call === "throttled a").length, 1);
  assert.deepEqual(drawing(), ["a", "b"], "the others still rest");
});

test("tabs left drawing beside a dialog rest after it", () => {
  const { page, invoke, drawing } = browser("a", "b", "c", "d");
  const silent = [];
  keepDrawing(invoke, { targetId: "a" }, silent);
  page.hasDialog = true;
  for (const targetId of ["b", "c"]) keepDrawing(invoke, { targetId }, silent);
  assert.deepEqual(drawing(), ["a", "b", "c"], "nothing may ask the page that waits");
  page.hasDialog = false;
  keepDrawing(invoke, { targetId: "d" }, silent);
  assert.deepEqual(drawing(), ["d"]);
});
