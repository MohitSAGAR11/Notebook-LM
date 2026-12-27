import assert from "node:assert/strict";
import { test } from "node:test";
import { shareSlots } from "../../src/search/shareSlots.js";

const ranked = (letters) => [...letters].map((documentId, i) => ({ documentId, i }));
const pick = (letters, limit) => shareSlots(ranked(letters), limit).map((p) => `${p.documentId}${p.i}`).join(" ");

test("one document can't fill every slot while another has something", () => {
  assert.equal(pick("aaaaaabc", 5), "a0 a1 a2 a3 b6");
});

test("a document fills the slots when there is no other", () => {
  assert.equal(pick("aaaaaa", 5), "a0 a1 a2 a3 a4");
});

test("results that already span documents are simply cut", () => {
  assert.equal(pick("aaaabbb", 5), "a0 a1 a2 a3 b4");
  assert.equal(pick("abcabc", 5), "a0 b1 c2 a3 b4");
  assert.equal(pick("ab", 5), "a0 b1");
  assert.equal(pick("aab", 1), "a0");
  assert.equal(pick("", 5), "");
});
