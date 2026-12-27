import { test } from "node:test";
import assert from "node:assert/strict";
import { withEarlier, withLater } from "../../src/components/workspace/stretches.js";

const stretch = (from, to, previous, next) => ({
  passages: Array.from({ length: to - from }, (_, i) => ({ id: `p${from + i}`, index: from + i })),
  previous,
  next,
});
const shape = ({ passages, previous, next }) => [passages.map((p) => p.index), previous, next];

test("a long document grows in both directions without repeating a passage", () => {
  const middle = stretch(3, 6, 0, 6);
  const longer = withLater(middle, stretch(6, 8, 2, null));
  assert.deepEqual(shape(longer), [[3, 4, 5, 6, 7], 0, null]);
  const whole = withEarlier(longer, stretch(0, 5, null, 5));
  assert.deepEqual(shape(whole), [[0, 1, 2, 3, 4, 5, 6, 7], null, null]);
  assert.equal(middle.passages.length, 3);
});

test("a document that got shorter meanwhile simply ends", () => {
  assert.deepEqual(shape(withLater(stretch(0, 3, null, 3), { passages: [], previous: null, next: null })), [[0, 1, 2], null, null]);
});
