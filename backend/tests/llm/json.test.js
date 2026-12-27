import assert from "node:assert/strict";
import { test } from "node:test";
import { safeParseJSON } from "../../src/llm/json.js";

test("reads plain, fenced and prose-wrapped JSON", () => {
  assert.deepEqual(safeParseJSON('{"a":1}'), { a: 1 });
  assert.deepEqual(safeParseJSON('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(safeParseJSON('Sure, here it is: {"a":[1,2]} Hope that helps.'), { a: [1, 2] });
  assert.deepEqual(safeParseJSON("[1,2]"), [1, 2]);
});

test("brackets and quotes inside strings don't end the block", () => {
  assert.deepEqual(safeParseJSON('x {"a":"} \\" ]","b":2} y'), { a: '} " ]', b: 2 });
});

test("brackets in the prose before the JSON are skipped", () => {
  assert.deepEqual(safeParseJSON('Based on [the notes]: {"a":1}'), { a: 1 });
});

test("returns null for truncated output, prose and non-strings, without logging the text", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  assert.equal(safeParseJSON('{"secret":"salary'), null);
  assert.equal(safeParseJSON("no json here"), null);
  assert.equal(safeParseJSON(null), null);
  assert.equal(safeParseJSON(7), null);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map((c) => c.arguments)), /salary/);
});

test("passes an already parsed object through", () => {
  const value = { a: 1 };
  assert.equal(safeParseJSON(value), value);
});
