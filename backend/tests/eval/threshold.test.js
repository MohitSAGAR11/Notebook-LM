import assert from "node:assert/strict";
import { test } from "node:test";
import { distribution, ratesAt, recommendThreshold } from "../../eval/lib/threshold.js";

test("separable scores give a threshold between the two groups", () => {
  const { recommended, bestBalance } = recommendThreshold({ answerable: [3, 5, 8], unanswerable: [-9, -4, -1] });
  assert.ok(recommended.threshold > -1 && recommended.threshold < 3);
  assert.deepEqual([recommended.answerableRefused, recommended.unanswerableRefused], [0, 1]);
  assert.deepEqual(bestBalance, recommended);
});

test("overlapping scores show the trade-off, and the recommendation loses no answer", () => {
  const { recommended, bestBalance } = recommendThreshold({ answerable: [-2, 4, 5, 6], unanswerable: [-9, 1, 2, 4.5] });
  assert.deepEqual([bestBalance.answerableRefused, bestBalance.unanswerableRefused], [0.25, 0.75]);
  assert.deepEqual([recommended.answerableRefused, recommended.unanswerableRefused], [0, 0.25]);
});

test("on a tie the lower threshold wins, because it answers more questions", () => {
  const { bestBalance } = recommendThreshold({ answerable: [-2, 4, 5, 6], unanswerable: [-9, -8, 1, 4.5] });
  assert.equal(bestBalance.answerableRefused, 0);
});

test("a question with no passage at all counts as the lowest score", () => {
  assert.equal(recommendThreshold({ answerable: [2, 3], unanswerable: [null, -5] }).recommended.unanswerableRefused, 1);
  assert.equal(ratesAt(-100, { answerable: [1], unanswerable: [null] }).unanswerableRefused, 1);
});

test("without both groups there is no recommendation", () => {
  assert.equal(recommendThreshold({ answerable: [1], unanswerable: [] }), null);
});

test("the distribution is described by quartiles", () => {
  assert.deepEqual(distribution([1, 2, 3, 4]), { n: 4, min: 1, p25: 1, median: 2, p75: 3, max: 4 });
  assert.deepEqual(distribution([]), { n: 0, min: null, p25: null, median: null, p75: null, max: null });
});
