import assert from "node:assert/strict";
import { test } from "node:test";
import { createReranker } from "../../src/search/reranker.js";

const byLength = async (_query, texts) => texts.map((text) => text.length);

test("scores come back in the order of the texts, in small batches", async () => {
  const sizes = [];
  const reranker = createReranker({
    loadScorer: async () => async (query, texts) => {
      sizes.push(texts.length);
      return byLength(query, texts);
    },
  });
  const texts = Array.from({ length: 20 }, (_, i) => "x".repeat((i * 7) % 20));
  assert.deepEqual(await reranker.score("q", texts), texts.map((t) => t.length));
  assert.ok(Math.max(...sizes) <= 8);
});

test("the model loads once, on first use, even for questions asked together", async () => {
  let loads = 0;
  const reranker = createReranker({ loadScorer: async () => ((loads += 1), byLength) });
  assert.deepEqual(await reranker.score("q", []), []);
  assert.equal(loads, 0);
  await Promise.all([reranker.warmUp(), reranker.score("q", ["a"]), reranker.score("q", ["b"])]);
  assert.equal(loads, 1);
});

test("one failed load is retried, and a lasting failure can recover later", async () => {
  let failures = 1;
  const loadScorer = async () => {
    if (failures-- > 0) throw new Error("system error 13");
    return byLength;
  };
  assert.deepEqual(await createReranker({ loadScorer }).score("q", ["abc"]), [3]);

  failures = 2;
  const unlucky = createReranker({ loadScorer });
  await assert.rejects(unlucky.score("q", ["abc"]), /Could not load the reranking model: system error 13/);
  assert.deepEqual(await unlucky.score("q", ["abc"]), [3]);
});
