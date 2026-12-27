import { test } from "node:test";
import assert from "node:assert/strict";
import { pagesFor, STEPS, stepsFor, tipsFor } from "../../src/components/guide/guideContent.js";
import { parseRoute } from "../../src/components/shell/routes.js";

const DEMO = { isDemo: true, isAdmin: false };
const COLLEAGUE = { isDemo: false, isAdmin: false };
const ADMIN = { isDemo: false, isAdmin: true };

test("every page the guide names has an address that works", () => {
  const names = pagesFor(ADMIN).map((page) => parseRoute(page.href).name);
  assert.deepEqual(names, ["ask", "library", "conflicts", "actions", "quality", "gaps", "sources"]);
});

test("only admins are told about the page only they can open", () => {
  assert.ok(!pagesFor(COLLEAGUE).some((page) => page.href === "#/sources"));
  assert.ok(!pagesFor(DEMO).some((page) => page.href === "#/sources"));
});

test("demo visitors get every step", () => {
  assert.deepEqual(stepsFor(DEMO), STEPS);
});

test("people with their own account aren't told to switch person, which they can't do", () => {
  const text = JSON.stringify([stepsFor(COLLEAGUE), tipsFor(COLLEAGUE)]);
  assert.doesNotMatch(text, /View as|invented|demo/i);
  assert.equal(stepsFor(COLLEAGUE).length, 3);
});
