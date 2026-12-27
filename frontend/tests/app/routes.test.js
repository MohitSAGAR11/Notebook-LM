import { test } from "node:test";
import assert from "node:assert/strict";
import { documentHref, parseRoute, withoutPersona } from "../../src/components/shell/routes.js";

test("reads each page from its hash", () => {
  const names = ["#/", "", "#/ask", "#/library", "#/conflicts", "#/actions", "#/quality", "#/gaps", "#/sources", "#/guide"].map(
    (hash) => parseRoute(hash).name,
  );
  assert.deepEqual(names, ["landing", "landing", "ask", "library", "conflicts", "actions", "quality", "gaps", "sources", "guide"]);
});

test("old notebook links still open the workspace", () => {
  assert.equal(parseRoute("#/desk").name, "ask");
});

test("anchors on the front page stay on the front page", () => {
  assert.equal(parseRoute("#pipeline").name, "landing");
});

test("an unknown page is not mistaken for another one", () => {
  assert.equal(parseRoute("#/asking").name, "missing");
  assert.equal(parseRoute("#/constructor").name, "missing");
});

test("reads the demo person from the address, in lower case", () => {
  assert.equal(parseRoute("#/ask?as=Intern").as, "intern");
  assert.equal(parseRoute("#/ask").as, null);
  assert.equal(parseRoute("#/ask?as=<script>").as, null);
});

test("removes the person from the address once it is used, and keeps the rest", () => {
  assert.equal(withoutPersona("#/library/d1?p=c%201&as=hr"), "#/library/d1?p=c+1");
  assert.equal(withoutPersona("#/ask?as=hr"), "#/ask");
});

test("document links survive odd ids and point at a passage", () => {
  const route = parseRoute(documentHref("a/b c", "chunk 1"));
  assert.equal(route.name, "document");
  assert.equal(route.id, "a/b c");
  assert.equal(route.passage, "chunk 1");
});

test("a broken address doesn't crash the page", () => {
  assert.equal(parseRoute("#/library/%E0%A4%A").name, "missing");
});
