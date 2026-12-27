import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GUEST_LIMITS,
  pagesFor as pagesOf,
  UPLOAD_MAX_BYTES,
  UPLOADS_PER_USER,
  USER_MAX_PASSAGES,
} from "../../../backend/src/documents/limits.js";
import { FRONT_STEPS, pagesFor, stepsFor, tipsFor } from "../../src/components/guide/guideContent.js";
import { FAQ } from "../../src/components/landing/content.js";
import { parseRoute } from "../../src/components/shell/routes.js";
import { formatBytes } from "../../src/lib/api.js";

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

test("the front page starts with opening the app and adding a file, not with the demo", () => {
  assert.deepEqual(FRONT_STEPS.slice(0, 2).map((step) => step.title), ["Open the app", "Add a file"]);
  assert.match(FRONT_STEPS[0].body, /“Use my own file”/);
  assert.doesNotMatch(JSON.stringify(FRONT_STEPS), /View as|invented|made-up|demo/i);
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

test("the sizes people read about are the ones the server allows", () => {
  const size = `up to ${formatBytes(UPLOAD_MAX_BYTES)}`;
  const guestRoom = `about ${pagesOf(GUEST_LIMITS.passages).toLocaleString("en")} pages`;
  const ownRoom = `${UPLOADS_PER_USER} files and about ${pagesOf(USER_MAX_PASSAGES).toLocaleString("en")} pages`;
  const says = (content, text) => assert.ok(JSON.stringify(content).includes(text), text);
  for (const content of [tipsFor(GUEST), tipsFor(COLLEAGUE), FAQ]) says(content, size);
  for (const content of [tipsFor(GUEST), FAQ]) says(content, guestRoom);
  for (const content of [tipsFor(COLLEAGUE), FAQ]) says(content, ownRoom);
});
