import assert from "node:assert/strict";
import { test } from "node:test";
import { containsQuote, percentile, scoreQuestion, summariseRetrieval } from "../../eval/lib/metrics.js";

const QUOTE = "Staff may carry over five unused days into the next year";

test("a quote is found when only the whitespace differs", () => {
  assert.equal(containsQuote(`Leave.\n\nStaff may  carry over\nfive unused days into the next year. More.`, QUOTE), true);
});

test("a changed fact is not the quote", () => {
  assert.equal(containsQuote("Staff may carry over ten unused days into the next year.", QUOTE), false);
});

test("a quote cut by a chunk boundary counts only when most of it is there", () => {
  assert.equal(containsQuote("Policy text. Staff may carry over five unused days into", QUOTE), true, "first 8 of 11 words");
  assert.equal(containsQuote("over five unused days into the next year. More text.", QUOTE), true, "last 8 of 11 words");
  assert.equal(containsQuote("Policy text. Staff may carry over five", QUOTE), false, "first 5 of 11 words");
});

test("most of a quote in the middle of a passage is a different sentence, not a cut", () => {
  assert.equal(containsQuote("Staff may carry over five unused days into March only. More text.", QUOTE), false);
});

test("a full stop dropped by the splitter does not hide a quote", () => {
  assert.equal(containsQuote("The cap is 180 Meals are extra", "The cap is 180. Meals are extra."), true);
});

test("short words inside longer ones do not match", () => {
  assert.equal(containsQuote("The cap is 1800 dollars", "cap is 180"), false);
});

test("an empty quote is a labelling mistake, not a match", () => {
  assert.throws(() => containsQuote("anything", "  "), /empty quote/i);
});

const question = (over = {}) => ({ id: "q1", type: "single", expect: [{ doc: "leave", quote: QUOTE }], ...over });
const passage = (doc, text = "Nothing here") => ({ doc, text });

test("the passage must come from the expected document", () => {
  const result = scoreQuestion(question(), [passage("old-leave", QUOTE), passage("leave", QUOTE)]);
  assert.deepEqual(result.ranks, [2]);
  assert.equal(result.reciprocalRank, 0.5);
  assert.equal(result.hitAny, true);
});

test("a hit below the fifth passage does not count", () => {
  const filler = Array.from({ length: 5 }, () => passage("x"));
  const result = scoreQuestion(question(), [...filler, passage("leave", QUOTE)]);
  assert.equal(result.hitAny, false);
  assert.equal(result.reciprocalRank, 0);
});

test("multi-document questions separate any from all", () => {
  const multi = question({ type: "multi", expect: [{ doc: "leave", quote: QUOTE }, { doc: "travel", quote: "cap is 180" }] });
  const one = scoreQuestion(multi, [passage("leave", QUOTE)]);
  assert.deepEqual([one.hitAny, one.hitAll], [true, false]);
  const both = scoreQuestion(multi, [passage("travel", "The cap is 180 a night"), passage("leave", QUOTE)]);
  assert.deepEqual([both.hitAny, both.hitAll, both.reciprocalRank], [true, true, 1]);
});

test("a passage below the top five counts only as given to the model", () => {
  const filler = Array.from({ length: 6 }, () => passage("travel", "nothing"));
  const scored = scoreQuestion(question(), [...filler, passage("leave", QUOTE)]);
  assert.deepEqual([scored.hitAny, scored.isGivenAny, scored.isGivenAll, scored.given], [false, true, true, 7]);
  const metrics = summariseRetrieval([{ type: "single", isAnswerable: true, latencyMs: 1, ...scored }]);
  assert.deepEqual([metrics.hitRate5, metrics.givenRate, metrics.givenRateAll, metrics.passagesGiven], [0, 1, 1, 7]);
});

test("percentiles use the nearest rank and an empty list has none", () => {
  assert.equal(percentile([5, 1, 3, 2, 4], 0.5), 3);
  assert.equal(percentile([1, 2, 3, 4, 100], 0.95), 100);
  assert.equal(percentile([], 0.5), null);
});

test("unanswerable questions never count towards the hit rate", () => {
  const rows = [
    { type: "single", isAnswerable: true, hitAny: true, hitAll: true, reciprocalRank: 1, latencyMs: 10 },
    { type: "multi", isAnswerable: true, hitAny: true, hitAll: false, reciprocalRank: 0.5, latencyMs: 20 },
    { type: "unanswerable", isAnswerable: false, latencyMs: 30 },
  ];
  const metrics = summariseRetrieval(rows);
  assert.equal(metrics.questions, 2);
  assert.equal(metrics.hitRate5, 1);
  assert.equal(metrics.hitRate5All, 0.5);
  assert.equal(metrics.mrr, 0.75);
  assert.equal(metrics.unanswerableQuestions, 1);
  assert.equal(metrics.byType.multi.hitRate5All, 0);
  assert.equal(metrics.byType.unanswerable, undefined);
  assert.equal(metrics.latencyMsP50, 20);
});
