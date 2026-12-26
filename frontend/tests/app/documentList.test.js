import { test } from "node:test";
import assert from "node:assert/strict";
import { byNewest, canDelete, filterDocuments, isAdminsOnly, sourceNames } from "../../src/components/workspace/documentList.js";

const doc = (title, sourceName, labels = [], extra = {}) => ({
  title, sourceName, access: labels.map((label) => ({ principal: label, label })), aclStatus: "ok", ...extra,
});
const DOCS = [
  doc("Employee handbook", "Brightpine files", ["Everyone at Brightpine"], { updatedAt: "2026-01-02" }),
  doc("Pay bands 2026", "Brightpine files", ["HR team"], { updatedAt: "2026-04-01" }),
  doc("Taxi question", "Brightpine Slack", ["#ops-help members"], { updatedAt: null }),
];
const titles = (docs) => docs.map((d) => d.title);

test("finds documents by title, source or team, in any order of words", () => {
  assert.deepEqual(titles(filterDocuments(DOCS, { text: "HANDBOOK employee", source: "" })), ["Employee handbook"]);
  assert.deepEqual(titles(filterDocuments(DOCS, { text: "hr team", source: "" })), ["Pay bands 2026"]);
  assert.equal(filterDocuments(DOCS, { text: "  ", source: "" }).length, 3);
});

test("text and source narrow together", () => {
  assert.deepEqual(titles(filterDocuments(DOCS, { text: "taxi", source: "Brightpine files" })), []);
});

test("lists each source once, in order", () => {
  assert.deepEqual(sourceNames(DOCS), ["Brightpine files", "Brightpine Slack"]);
});

test("sorts newest first, undated last, without changing the input", () => {
  const before = titles(DOCS);
  assert.deepEqual(titles(byNewest(DOCS)), ["Pay bands 2026", "Employee handbook", "Taxi question"]);
  assert.deepEqual(titles(DOCS), before);
});

test("a file whose permissions couldn't be read is marked admins only", () => {
  assert.equal(isAdminsOnly(doc("x", "y", [], { aclStatus: "unreadable" })), true);
  assert.equal(isAdminsOnly(DOCS[0]), false);
});

test("only a person's own upload can be deleted, not a Drive file they own", () => {
  assert.equal(canDelete({ connector: "upload", isMine: true }), true);
  assert.equal(canDelete({ connector: "drive", isMine: true }), false);
  assert.equal(canDelete({ connector: "upload", isMine: false }), false);
});
