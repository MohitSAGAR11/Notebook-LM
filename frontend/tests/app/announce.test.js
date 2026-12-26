import { test } from "node:test";
import assert from "node:assert/strict";
import { announce } from "../../src/components/workspace/announce.js";

const turn = (over) => ({ numbers: { 1: 1, 2: 2 }, conflicts: [], answer: "", ...over });

test("a disagreement is announced with a written answer and with passages alone", () => {
  for (const status of ["answered", "passages"]) {
    assert.match(announce(turn({ status, conflicts: [{ id: "c1" }] })), /documents disagree/, status);
    assert.doesNotMatch(announce(turn({ status })), /disagree/, status);
  }
});

test("an answer is read out without its markers and markdown signs", () => {
  const line = announce(turn({ status: "answered", answer: "**16 weeks** [1]." }));
  assert.match(line, /2 sources/);
  assert.match(line, /16 weeks/);
  assert.doesNotMatch(line, /\*|\[1\]/);
});

test("without a written answer, the server's reason is read out", () => {
  const line = announce(turn({ status: "passages", answer: "Visitors have used up today's written answers." }));
  assert.match(line, /^Visitors have used up today's written answers\. 2 sources found/);
});

test("nothing is announced before the first question, and failures speak for themselves", () => {
  assert.equal(announce(undefined), "");
  assert.equal(announce(turn({ status: "failed" })), "");
});
