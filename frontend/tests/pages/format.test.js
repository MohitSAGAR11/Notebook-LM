import assert from "node:assert/strict";
import test from "node:test";
import { formatDate, formatSince, joinNames, plural, safeUrl } from "../../src/components/pages/shared/format.js";

const NOW = new Date("2026-12-20T12:00:00Z");

test("formatDate returns a short date, and null instead of 'Invalid Date'", () => {
  assert.equal(formatDate("2026-12-14T12:00:00Z"), "14 Dec 2026");
  for (const bad of [null, undefined, "", "not a date"]) assert.equal(formatDate(bad), null);
});

test("formatSince moves from minutes to days to a plain date", () => {
  assert.equal(formatSince("2026-12-20T11:59:40Z", NOW), "just now");
  assert.equal(formatSince("2026-12-20T11:55:00Z", NOW), "5 minutes ago");
  assert.equal(formatSince("2026-12-20T09:00:00Z", NOW), "3 hours ago");
  assert.equal(formatSince("2026-12-18T12:00:00Z", NOW), "2 days ago");
  assert.equal(formatSince("2026-11-01T12:00:00Z", NOW), "1 Nov 2026");
});

test("formatSince never says a sync happened in the future", () => {
  assert.equal(formatSince("2026-12-20T12:00:30Z", NOW), "just now");
});

test("plural and joinNames read naturally", () => {
  assert.equal(plural(1, "question"), "1 question");
  assert.equal(plural(2, "person", "people"), "2 people");
  assert.equal(joinNames(["a"]), "a");
  assert.equal(joinNames(["a", "b", "c"]), "a, b and c");
});

test("safeUrl refuses script addresses and anything that isn't a full web address", () => {
  assert.equal(safeUrl("https://docs.google.com/x"), "https://docs.google.com/x");
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "/local", "", null, undefined]) {
    assert.equal(safeUrl(bad), null);
  }
});
