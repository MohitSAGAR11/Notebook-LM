import assert from "node:assert/strict";
import { test } from "node:test";
import { labelOrder } from "../../src/conflicts/nli.js";

test("the label order comes from the model's own config", () => {
  assert.deepEqual(labelOrder({ 0: "contradiction", 1: "entailment", 2: "neutral" }), {
    contradiction: 0,
    entailment: 1,
    neutral: 2,
  });
  assert.equal(labelOrder({ 0: "ENTAILMENT", 1: "NEUTRAL", 2: "CONTRADICTION" }).contradiction, 2);
});

test("a model without a contradiction label is refused", () => {
  assert.throws(() => labelOrder({ 0: "LABEL_0", 1: "LABEL_1", 2: "LABEL_2" }), /no contradiction/);
});
