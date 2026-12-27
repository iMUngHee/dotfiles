import assert from "node:assert/strict";
import test from "node:test";
import { changes } from "../scripts/tabs.js";
import { chunk } from "../scripts/read.js";

const root = (...children) => ({ role: "RootWebArea", children });

test("deltas include unnamed fields and changed values without printing them", () => {
  const fields = (checked, value) => root(
    {role:"checkbox", id:"1_2", checked},
    {role:"textbox", id:"1_3", value},
    {role:"slider", id:"1_4", value:checked ? 11 : 10});
  const result = changes(fields(false,"secret-1"), fields(true,"secret-2"));
  assert.match(result, /checkbox.*checked/);
  assert.match(result, /textbox.*value changed/);
  assert.match(result, /slider.*value changed/);
  assert.doesNotMatch(result, /secret/);
});

test("compare whole names and keep alerts ahead of noisy additions", () => {
  const text = name => ({role:"StaticText",name});
  const prefix = "z".repeat(210);
  assert.match(changes(root(text(prefix+"A")),root(text(prefix+"B"))), /\+/);
  const rows = Array.from({length:50},(_,i)=>text("row "+i));
  const result = changes(root(),root(...rows,{role:"alert",children:[text("Save failed")]}));
  assert.match(result.split("\n")[0],/Save failed/);
  assert.match(result,/omitted/);
});

test("continuation stops before a partial UID and preserves all data", () => {
  const prefix = "a".repeat(19992)+"\n";
  const suffix = "uid=1_412345 button Go";
  const text = prefix+suffix;
  assert.match(chunk(text),/--offset 19993/);
  assert.doesNotMatch(chunk(text),/uid=/);
  assert.equal(chunk(text,prefix.length),suffix);
});
