import { test } from "node:test";
import assert from "node:assert/strict";
import { averages, BATCH_TOKENS, toBatches } from "../../src/upload/batches.js";

test("passages of about the same length go together, and none is forgotten or done twice", () => {
  const lengths = Array.from({ length: 300 }, (_, i) => 1 + ((i * 37) % 512));
  const batches = toBatches(lengths);
  assert.deepEqual(batches.flat().sort((a, b) => a - b), lengths.map((_, i) => i));
  for (const batch of batches) {
    const longest = Math.max(...batch.map((i) => lengths[i]));
    assert.ok(batch.length * longest <= BATCH_TOKENS, `${batch.length} passages of ${longest}`);
  }
  assert.ok(batches.length < lengths.length / 4);
});

test("the longest come first, so a device with too little memory shows it at once", () => {
  assert.deepEqual(toBatches([5, BATCH_TOKENS + 1, 6]), [[1], [2, 0]]);
  assert.deepEqual(toBatches([]), []);
});

test("a passage's vector is the average of its words, without the filling, and has the length one", () => {
  // Two passages of up to three words, two numbers for each word.
  const words = Float32Array.from([1, 0, 3, 8, 100, 100, 0, 2, 0, 4, 0, 6]);
  const [first, second] = averages(words, { counts: [2, 3], width: 3, size: 2 });
  assert.deepEqual([...first].map((n) => n.toFixed(4)), ["0.4472", "0.8944"]); // (2, 4), without the 100s
  assert.deepEqual([...second], [0, 1]);
});
