import assert from "node:assert/strict";
import test from "node:test";
import { ageOf, countLine, decisionOf, newerSentence, splitAtClaim, stageOf } from "../../src/components/pages/conflicts/conflictView.js";
import { byDemand, gapsSummary, scopeLine } from "../../src/components/pages/gaps/gapView.js";

const conflict = (over = {}) => ({
  stage: "confirmed",
  status: "open",
  newer: "b",
  a: { title: "Travel policy 2024", updatedAt: "2024-03-01T12:00:00Z" },
  b: { title: "Travel policy 2026", updatedAt: "2026-02-01T12:00:00Z" },
  ...over,
});

test("a candidate says a second model hasn't checked it", () => {
  assert.match(stageOf(conflict({ stage: "candidate" })).note, /not checked by a second one/);
  assert.equal(stageOf(conflict({ stage: "something-new" })).label, "Candidate");
});

test("newer and older are only claimed when the server knows", () => {
  assert.deepEqual([ageOf(conflict(), "a"), ageOf(conflict(), "b")], ["older", "newer"]);
  assert.match(newerSentence(conflict()), /“Travel policy 2026” is the newer/);
  assert.equal(ageOf(conflict({ newer: null }), "a"), null);
  assert.match(newerSentence(conflict({ newer: null })), /can't tell/);
});

test("the claim is highlighted only when it is word for word in the passage", () => {
  assert.deepEqual(splitAtClaim("Meals up to 50 euros a day.", "50 euros"), {
    before: "Meals up to ",
    claim: "50 euros",
    after: " a day.",
  });
  assert.equal(splitAtClaim("Meals up to 50 euros a day.", "fifty euros"), null);
  assert.equal(splitAtClaim("Meals", null), null);
});

test("the count covers open contradictions and separates unchecked ones", () => {
  const list = [conflict(), conflict({ stage: "candidate" }), conflict({ status: "resolved" })];
  assert.equal(countLine(list), "2 open: 1 confirmed, 1 not checked yet.");
  assert.equal(countLine([conflict({ status: "dismissed" })]), "Nothing left to look at.");
  assert.equal(decisionOf(conflict()), null);
});

test("gaps are ordered by demand, then by date, without changing the input", () => {
  const gaps = Object.freeze([
    { question: "old", count: 2, lastAskedAt: "2026-01-01T00:00:00Z" },
    { question: "new", count: 2, lastAskedAt: "2026-02-01T00:00:00Z" },
    { question: "top", count: 5, lastAskedAt: "2025-01-01T00:00:00Z" },
  ]);
  assert.deepEqual(byDemand(gaps).map((g) => g.question), ["top", "new", "old"]);
  assert.equal(gapsSummary(gaps), "3 questions without an answer, asked 9 times in total.");
});

test("made-up questions are called made up, for admins too", () => {
  assert.match(scopeLine({ isSample: true, isAdmin: false }), /made up/);
  assert.match(scopeLine({ isSample: true, isAdmin: true }), /made up/);
  assert.match(scopeLine({ isSample: false, isAdmin: false }), /Only your own/);
});

test("a planted contradiction is called planted, whatever its stage", () => {
  for (const stage of ["candidate", "confirmed"]) {
    const { label, note } = stageOf(conflict({ stage, isSample: true }));
    assert.equal(label, "Planted example");
    assert.equal(note, "Planted in the demo company and found by the scan. The scan also raises false alarms: see");
  }
  assert.equal(stageOf(conflict({ isSample: false })).label, "Confirmed");
});

test("planted contradictions are counted apart from real findings", () => {
  const list = [conflict({ isSample: true, stage: "candidate" }), conflict({ stage: "candidate" }), conflict()];
  assert.equal(countLine(list), "3 open: 1 confirmed, 1 not checked yet, 1 planted in the demo.");
});
