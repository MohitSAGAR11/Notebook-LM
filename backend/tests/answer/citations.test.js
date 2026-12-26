import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveCitations, withoutMarkers } from "../../src/answer/citations.js";

const PASSAGES = ["p1", "p2", "p3", "p4", "p5"];
const resolve = (reply) => resolveCitations(reply, PASSAGES);

test("reads [1], [1, 2] and [1][2] and numbers them by first appearance", () => {
  assert.deepEqual(resolve("A [4]. B [2, 4]. C [2][5]."), { answer: "A [1]. B [2][1]. C [2][3].", cited: ["p4", "p2", "p5"] });
});

test("drops invented numbers and keeps the valid ones beside them", () => {
  assert.deepEqual(resolve("A [9]. B [0]. C [3, 42]."), { answer: "A. B. C [1].", cited: ["p3"] });
  assert.deepEqual(resolve("Nothing real here [7][99]."), { answer: "Nothing real here.", cited: [] });
});

test("reads ranges and the brackets some open models use", () => {
  assert.deepEqual(resolve("A [2-3]. B 【5†L1-L4】."), { answer: "A [1][2]. B [3].", cited: ["p2", "p3", "p5"] });
  assert.deepEqual(resolve("A [4-900]."), { answer: "A [1][2].", cited: ["p4", "p5"] });
});

test("a repeated number in one marker appears once", () => {
  assert.equal(resolve("A [2, 2].").answer, "A [1].");
});

test("code, years and ordinary brackets are left alone", () => {
  const reply = "Use `rows[0]` in [2026] [draft] [3].\n```js\nconst a = b[1];\n```";
  assert.deepEqual(resolve(reply), { answer: reply.replace("[3]", "[1]"), cited: ["p3"] });
});

test("a source list or a link on a marker can't turn citations into links", () => {
  assert.deepEqual(resolve("A [2](https://evil.example/x).\n\n[2]: https://evil.example\n[3]: Travel policy"), {
    answer: "A [1].",
    cited: ["p2"],
  });
});

test("withoutMarkers removes every marker", () => {
  assert.equal(withoutMarkers("25 days [1][3], see 【2】."), "25 days, see.");
});
