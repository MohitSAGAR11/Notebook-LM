import assert from "node:assert/strict";
import { test } from "node:test";
import { scoreConflicts } from "../../eval/lib/conflictsEval.js";

const planted = [
  { id: "carry", a: { doc: "leave", quote: "carry over five days" }, b: { doc: "faq", quote: "carry over ten days" } },
  { id: "hotel", a: { doc: "travel", quote: "cap is 180" }, b: { doc: "faq", quote: "cap is 220" } },
];
const found = (docA, textA, docB, textB) => ({ a: { doc: docA, text: textA }, b: { doc: docB, text: textB } });

test("a finding counts in either order when each passage holds its quote", () => {
  const { metrics } = scoreConflicts({
    planted,
    nearMisses: [],
    found: [found("faq", "You can carry over ten days.", "leave", "You can carry over five days.")],
  });
  assert.equal(metrics.recall, 0.5);
  assert.equal(metrics.precision, 1);
});

test("the right documents with the wrong passages is not a find", () => {
  const { metrics, missed } = scoreConflicts({
    planted,
    nearMisses: [],
    found: [found("leave", "Book in Hearth.", "faq", "Ask your manager.")],
  });
  assert.equal(metrics.recall, 0);
  assert.equal(metrics.precision, 0);
  assert.deepEqual(missed, ["carry", "hotel"]);
});

test("two findings of one planted conflict raise neither recall nor the count of conflicts found", () => {
  const same = found("leave", "carry over five days", "faq", "carry over ten days");
  const { metrics } = scoreConflicts({ planted, nearMisses: [], found: [same, same] });
  assert.deepEqual([metrics.recall, metrics.precision, metrics.plantedFound], [0.5, 1, 1]);
});

test("a near miss that was reported is counted on its own", () => {
  const nearMisses = [{ id: "regions", a: { doc: "x", quote: "in France" }, b: { doc: "y", quote: "in Spain" } }];
  const { metrics } = scoreConflicts({ planted, nearMisses, found: [found("y", "Only in Spain", "x", "Only in France")] });
  assert.deepEqual([metrics.nearMisses, metrics.nearMissesReported, metrics.precision], [1, 1, 0]);
});

test("nothing reported has no precision, rather than a perfect or zero one", () => {
  assert.equal(scoreConflicts({ planted, nearMisses: [], found: [] }).metrics.precision, null);
});
