import { test } from "node:test";
import assert from "node:assert/strict";
import { FRONT_STEPS, pagesFor, stepsFor, tipsFor } from "../../src/components/guide/guideContent.js";
import { parseRoute } from "../../src/components/shell/routes.js";

const DEMO = { isDemo: true, isAdmin: false };
const GUEST = { isDemo: false, isGuest: true, isAdmin: false };
const COLLEAGUE = { isDemo: false, isAdmin: false };
const ADMIN = { isDemo: false, isAdmin: true };
const hrefs = (user) => pagesFor(user).map((page) => page.href);

test("every page the guide names has an address that works", () => {
  const names = pagesFor(ADMIN).map((page) => parseRoute(page.href).name);
  assert.deepEqual(names, ["ask", "library", "conflicts", "actions", "quality", "gaps", "sources"]);
});

test("only admins are told about the page only they can open", () => {
  for (const user of [COLLEAGUE, DEMO, GUEST]) assert.ok(!hrefs(user).includes("#/sources"));
});

test("guests hear about the pages that work with their own files", () => {
  assert.deepEqual(hrefs(GUEST), ["#/ask", "#/library"]);
});

test("the front page tells newcomers they can use their own file", () => {
  assert.equal(FRONT_STEPS.length, 5);
  assert.match(FRONT_STEPS[0].body, /your own file/);
});

test("demo visitors learn to pick and switch people", () => {
  assert.match(JSON.stringify(stepsFor(DEMO)), /View as/);
});

test("people with their own files aren't told to switch person, which they can't do", () => {
  for (const user of [GUEST, COLLEAGUE]) {
    const text = JSON.stringify([stepsFor(user), tipsFor(user)]);
    assert.doesNotMatch(text, /View as|invented|demo|suggested/i);
    assert.match(stepsFor(user)[0].title, /Add a file/);
  }
});

test("guests are told when their files go, and account holders aren't", () => {
  const mentions = (user) => /deleted after a day/.test(JSON.stringify(stepsFor(user)));
  assert.deepEqual([mentions(GUEST), mentions(COLLEAGUE)], [true, false]);
});
