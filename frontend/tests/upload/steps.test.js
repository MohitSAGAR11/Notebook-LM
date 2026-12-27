import { test } from "node:test";
import assert from "node:assert/strict";
import { noteFor, progressOf, statusOf, stepsOf, timeLeft } from "../../src/upload/steps.js";

const PHASES = {
  opening: { name: "reading", page: 0, pages: null, progress: 0 },
  reading: { name: "reading", page: 12, pages: 320, progress: 12 / 320 },
  loading: { name: "preparing", step: "model", progress: 0.4 },
  preparing: { name: "preparing", step: "passages", progress: 0.25, spentMs: 60_000 },
  sending: { name: "sending", progress: 0.6 },
  saving: { name: "saving", since: 0 },
};
const values = (phase, elapsed = 0) => stepsOf(phase, elapsed).map((step) => step.value);
const states = (phase) => stepsOf(phase, 0).map((step) => step.state);

test("each step says how far it is, and the others wait or are done", () => {
  assert.deepEqual(values(PHASES.opening), ["Opening", "Waiting", "Waiting"]);
  assert.deepEqual(values(PHASES.reading), ["Page 12 of 320", "Waiting", "Waiting"]);
  assert.deepEqual(values(PHASES.loading), ["Done", "Loading, 40%", "Waiting"]);
  assert.deepEqual(values(PHASES.preparing), ["Done", "25%, 3 min left", "Waiting"]);
  assert.deepEqual(values(PHASES.sending), ["Done", "Done", "Sending, 60%"]);
  assert.deepEqual(values(PHASES.saving, 7), ["Done", "Done", "7s"]);
  assert.deepEqual(states(PHASES.preparing), ["done", "current", "waiting"]);
});

test("the time left is only guessed once there is something to go by", () => {
  assert.equal(timeLeft(2, 0.01), "");
  assert.equal(timeLeft(60, 0), "");
  assert.equal(timeLeft(30, 0.99), "1 min left");
  assert.equal(timeLeft(60, 0.4), "2 min left");
  assert.equal(timeLeft(300, 0.1), "45 min left");
});

test("the bar shows a share where there is one", () => {
  assert.equal(progressOf(PHASES.opening), null);
  assert.equal(progressOf(PHASES.preparing), 0.25);
  assert.equal(progressOf(PHASES.sending), 0.6);
  assert.equal(progressOf(PHASES.saving), null);
});

test("people learn what they may do meanwhile, and screen readers hear each step once", () => {
  assert.match(noteFor(PHASES.preparing, 0), /keep this tab open/i);
  assert.match(noteFor(PHASES.saving, 0), /can't be stopped/);
  assert.match(noteFor(PHASES.saving, 60), /Still working/);
  assert.equal(noteFor(PHASES.sending, 0), noteFor(PHASES.reading, 0));
  for (const phase of Object.values(PHASES)) assert.match(statusOf(phase), /\.$/);
  assert.equal(statusOf(PHASES.loading), statusOf(PHASES.preparing));
  assert.equal(statusOf({ name: "idle" }), "");
});
