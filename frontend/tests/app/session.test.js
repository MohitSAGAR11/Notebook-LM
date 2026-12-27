import { test } from "node:test";
import assert from "node:assert/strict";
import { createGuard, initialSession, nextStep, refusalFor, sessionReducer } from "../../src/lib/session.js";

const intern = { id: "1", name: "Priya", isDemo: true, personaKey: "intern" };
const hr = { id: "2", name: "Tomas", isDemo: true, personaKey: "hr" };
const real = { id: "3", name: "Asha", isDemo: false, personaKey: null };
const guest = { id: "5", name: "Guest", isDemo: false, isGuest: true, personaKey: null };
const other = { id: "4", name: "Ben", isDemo: false, personaKey: null };

const play = (...actions) => actions.reduce(sessionReducer, initialSession);
const signIn = (user) => ({ type: "signed-in", user });
const asked = (question) => ({ type: "asked", question });

test("only the newest ticket counts", () => {
  const guard = createGuard();
  const first = guard.next();
  const second = guard.next();
  assert.equal(first(), false);
  assert.equal(second(), true);
  guard.invalidate();
  assert.equal(second(), false);
});

test("every change of person gets a new epoch", () => {
  const first = play(signIn(intern));
  const second = sessionReducer(first, signIn(hr));
  assert.ok(second.epoch > first.epoch);
  assert.ok(sessionReducer(second, { type: "expired" }).epoch > second.epoch);
});

test("the old person stays on screen until the new session is ready", () => {
  const state = play(signIn(intern), { type: "entering", persona: "hr" });
  assert.equal(state.status, "signed-in");
  assert.equal(state.user, intern);
  assert.equal(state.switchingTo, "hr");
});

test("a failed switch keeps the current person and says so", () => {
  const state = play(signIn(intern), { type: "entering", persona: "hr" }, { type: "failed", error: "No connection" });
  assert.equal(state.status, "signed-in");
  assert.equal(state.user, intern);
  assert.equal(state.switchingTo, null);
  assert.equal(state.error, "No connection");
});

test("following a persona link clears the current person at once", () => {
  const before = play(signIn(hr));
  const state = sessionReducer(before, { type: "entering", persona: "intern", isFresh: true });
  assert.equal(state.status, "loading");
  assert.equal(state.user, null);
  assert.ok(state.epoch > before.epoch);
});

test("the last question carries over between demo people", () => {
  const state = play(signIn(intern), asked("What is the budget?"), signIn(hr));
  assert.deepEqual(state.carried, { question: "What is the budget?", from: "Priya" });
});

test("nothing carries over before anything was asked", () => {
  assert.equal(play(signIn(intern), signIn(hr)).carried, null);
});

test("a question never crosses between a demo person and a real account, or two accounts", () => {
  assert.equal(play(signIn(intern), asked("Q"), signIn(real)).carried, null);
  assert.equal(play(signIn(real), asked("Q"), { type: "expired" }, signIn(intern)).carried, null);
  assert.equal(play(signIn(real), asked("Q"), { type: "expired" }, signIn(other)).carried, null);
});

test("an expired session keeps the question for the same account and explains itself", () => {
  const expired = play(signIn(real), asked("Q"), { type: "expired" });
  assert.equal(expired.status, "signed-out");
  assert.equal(expired.user, null);
  assert.ok(expired.notice);
  assert.equal(sessionReducer(expired, signIn(real)).carried.question, "Q");
});

test("signing out forgets the question", () => {
  assert.equal(play(signIn(intern), asked("Q"), { type: "signed-out" }, signIn(intern)).carried, null);
});

test("a question noted after the person left is ignored", () => {
  assert.equal(play(asked("Q")).lastQuestion, null);
});

test("decides what an app page should do next", () => {
  const inAs = (user) => play(signIn(user));
  const step = (session, opts) => nextStep(session, { hasToken: false, as: null, ...opts });
  assert.equal(step(initialSession, {}), "choose");
  assert.equal(step(initialSession, { hasToken: true }), "restore");
  assert.equal(step(initialSession, { hasToken: true, as: "hr" }), "restore");
  assert.equal(step(initialSession, { as: "hr" }), "enter");
  assert.equal(step(inAs(hr), {}), "ready");
  assert.equal(step(inAs(hr), { as: "hr" }), "drop-link");
  assert.equal(step(inAs(hr), { as: "intern" }), "enter");
  assert.equal(step(inAs(real), { as: "intern" }), "refuse-link");
  assert.equal(step(play({ type: "restoring" }), { as: "hr" }), "wait");
  assert.equal(step(play({ type: "restoring" }, { type: "failed", error: "x", canRetry: true }), { hasToken: true }), "retry");
});

test("a link for guests starts a visit once, and never throws anybody's own files away", () => {
  const step = (session, as) => nextStep(session, { hasToken: false, as });
  assert.equal(step(initialSession, "guest"), "enter");
  assert.equal(step(play(signIn(hr)), "guest"), "enter");
  assert.equal(step(play(signIn(guest)), "guest"), "drop-link");
  assert.equal(step(play(signIn(guest)), "intern"), "refuse-link");
  assert.equal(step(play(signIn(real)), "guest"), "refuse-link");
  assert.match(refusalFor(guest, "intern"), /Leave first/);
  assert.match(refusalFor(real, "guest"), /already add your own files/);
  assert.match(refusalFor(real, "intern"), /your own account/);
});

test("a guest's question goes to nobody else", () => {
  assert.equal(play(signIn(guest), asked("Q"), signIn(intern)).carried, null);
  assert.equal(play(signIn(intern), asked("Q"), signIn(guest)).carried, null);
});

test("a visit that ended says the files are gone, and leaving says so too", () => {
  assert.match(play(signIn(guest), { type: "expired", isVisit: true }).notice, /files are deleted/);
  // After a reload nobody is signed in yet when the server says that the visit is over.
  assert.match(play({ type: "restoring" }, { type: "expired", isVisit: true }).notice, /files are deleted/);
  assert.doesNotMatch(play(signIn(real), { type: "expired" }).notice, /deleted/);
  const left = play(signIn(guest), { type: "signed-out", notice: "Your files are deleted." });
  assert.deepEqual([left.status, left.notice, left.user], ["signed-out", "Your files are deleted.", null]);
  assert.equal(play(signIn(real), { type: "signed-out" }).notice, null);
});
