import assert from "node:assert/strict";
import { test } from "node:test";
import { roomFor } from "../../src/shared/passages.js";

const passage = (text, heading = null) => ({ heading, page: null, text });
const repeated = (amount, ...of) => Array.from({ length: amount }, () => passage(...of));

test("ordinary passages take one place each, however short", () => {
  assert.equal(roomFor([]), 0);
  assert.equal(roomFor([passage("Yes.")]), 1);
  assert.equal(roomFor(repeated(100, "A page of an English book. ".repeat(37))), 100); // 999 characters
});

test("text that takes more bytes takes more room", () => {
  const hindi = "क".repeat(1000);
  assert.equal(roomFor(repeated(100, hindi)), 250); // three bytes a letter, and 1,200 bytes a place
  assert.equal(roomFor(repeated(100, "Text.", "A > ".repeat(300))), 101);
  assert.equal(roomFor([...repeated(75, "Short."), ...repeated(25, hindi)]), 100); // the average counts
});
