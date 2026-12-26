import { test } from "node:test";
import assert from "node:assert/strict";
import { fileCitations, placeLabel, splitMarkers } from "../../src/lib/sources.js";

const citation = (n, chunkId, extra = {}) => ({ n, chunkId, documentId: "d", title: "Handbook", text: "Text", ...extra });

test("numbers new passages in the order they are first cited", () => {
  const { register, numbers } = fileCitations([], [citation(1, "a"), citation(2, "b")]);
  assert.deepEqual(register.map((s) => [s.number, s.chunkId]), [[1, "a"], [2, "b"]]);
  assert.deepEqual(numbers, { 1: 1, 2: 2 });
});

test("a passage keeps its number when a later answer cites it under another marker", () => {
  const first = fileCitations([], [citation(1, "a"), citation(2, "b")]);
  const second = fileCitations(first.register, [citation(1, "c"), citation(2, "b")]);
  assert.deepEqual(second.numbers, { 1: 3, 2: 2 });
  assert.equal(second.register.length, 3);
});

test("filing citations never changes the register it was given", () => {
  const before = Object.freeze([]);
  fileCitations(before, [citation(1, "a")]);
  assert.equal(before.length, 0);
});

test("two markers for the same passage share one number", () => {
  const { register, numbers } = fileCitations([], [citation(1, "a"), citation(3, "a")]);
  assert.equal(register.length, 1);
  assert.deepEqual(numbers, { 1: 1, 3: 1 });
});

test("splits markers out of text and shows the notebook number", () => {
  assert.deepEqual(splitMarkers("Core hours [1], returns [2].", { 1: 4, 2: 7 }), [
    "Core hours ",
    { marker: 1, number: 4 },
    ", returns ",
    { marker: 2, number: 7 },
    ".",
  ]);
});

test("splits markers that touch each other", () => {
  assert.deepEqual(splitMarkers("[1][2]", { 1: 1, 2: 2 }), [
    { marker: 1, number: 1 },
    { marker: 2, number: 2 },
  ]);
});

test("a marker without a citation stays plain text", () => {
  assert.deepEqual(splitMarkers("See [9] and [0].", { 1: 1 }), ["See [9] and [0]."]);
});

test("inherited object keys are never taken for citations", () => {
  assert.deepEqual(splitMarkers("[constructor] [1]", {}), ["[constructor] [1]"]);
});

test("says where a passage sits, using what the source knows", () => {
  assert.equal(placeLabel({ heading: "Parental leave", page: 11 }), "Parental leave, page 11");
  assert.equal(placeLabel({ heading: null, page: 2 }), "Page 2");
  assert.equal(placeLabel({ heading: "Claims", page: null }), "Claims");
  assert.equal(placeLabel({ kind: "thread" }), "Thread");
  assert.equal(placeLabel({}), "Passage");
});
