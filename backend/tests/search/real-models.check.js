/**
 * Checks the real embedder and reranker on a few passages. Not part of
 * `npm test`: it downloads about 46 MB the first time. Run it by hand:
 *   node tests/search/real-models.check.js
 */
import assert from "node:assert/strict";
import { createEmbedder, EMBEDDING_DIMENSIONS } from "../../src/embedder.js";
import { createReranker } from "../../src/search/reranker.js";

const PASSAGES = {
  leave: "Leave policy\nAnnual leave\nFull-time employees receive 25 days of paid annual leave each calendar year.",
  meals: "Travel policy\nMeals\nWhile travelling you can claim up to 40 dollars a day for meals. Keep the receipts.",
  returns: "Returns policy\nWindow\nCustomers can return unused goods within 60 days of delivery for a full refund.",
  forklift: "Warehouse safety\nForklifts\nOnly certified drivers may use a forklift, and never with a passenger.",
};
const QUESTIONS = [
  ["How many vacation days do I get?", "leave"],
  ["What can I spend on food during a business trip?", "meals"],
  ["How long does a customer have to send something back?", "returns"],
  ["Who is allowed to drive a forklift?", "forklift"],
  ["What is the wifi password in the office?", null],
  ["Which company won the 2022 World Cup sponsorship?", null],
];

const embedder = createEmbedder();
const reranker = createReranker();
await embedder.warmUp();
await reranker.warmUp();

const names = Object.keys(PASSAGES);
const texts = Object.values(PASSAGES);
const vectors = await embedder.embedTexts(texts);
assert.ok(vectors.every((v) => v.length === EMBEDDING_DIMENSIONS));

const cosine = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0); // vectors are normalized
const best = (scores) => names[scores.indexOf(Math.max(...scores))];

for (const [question, expected] of QUESTIONS) {
  const query = await embedder.embedQuery(question);
  const similarities = vectors.map((vector) => cosine(query, vector));
  const logits = await reranker.score(question, texts);
  console.log(`\n${question}  (answered by: ${expected ?? "nothing"})`);
  console.table(names.map((name, i) => ({ name, cosine: +similarities[i].toFixed(3), logit: +logits[i].toFixed(2) })));
  if (expected) {
    assert.equal(best(similarities), expected, `embedder: ${question}`);
    assert.equal(best(logits), expected, `reranker: ${question}`);
  }
}
console.log("\nEvery answerable question ranked its passage first, with both models.");
