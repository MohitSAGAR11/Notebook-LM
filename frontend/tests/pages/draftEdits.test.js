import assert from "node:assert/strict";
import test from "node:test";
import { dropEdit, hasEdits, keepEdit, keepOpenOnly, textOf } from "../../src/components/pages/actions/draftEdits.js";

const action = (id, draft = "Hello") => ({ id, draft });

test("typed text is kept per draft, and an untouched draft shows the server's text", () => {
  const edits = keepEdit({}, action("a"), "Hello there");
  assert.equal(textOf(edits, action("a")), "Hello there");
  assert.equal(textOf(edits, action("b", "Other")), "Other");
  assert.deepEqual([hasEdits(edits, action("a")), hasEdits(edits, action("b"))], [true, false]);
});

test("typing back to the saved text leaves nothing unsaved", () => {
  const edits = keepEdit(keepEdit({}, action("a"), "Hello there"), action("a"), "Hello");
  assert.deepEqual(edits, {});
});

test("an emptied draft counts as a change", () => {
  const edits = keepEdit({}, action("a"), "");
  assert.equal(hasEdits(edits, action("a")), true);
  assert.equal(textOf(edits, action("a")), "");
});

test("dropping one draft's changes leaves the others and the input alone", () => {
  const before = Object.freeze({ a: "1", b: "2" });
  assert.deepEqual(dropEdit(before, "a"), { b: "2" });
  assert.deepEqual(before, { a: "1", b: "2" });
});

test("text for a draft that was decided elsewhere is forgotten, and nothing else", () => {
  const edits = Object.freeze({ a: "1", b: "2", gone: "3" });
  const actions = [{ id: "a", status: "sent" }, { id: "b", status: "proposed" }];
  assert.deepEqual(keepOpenOnly(edits, actions), { b: "2" });
  assert.equal(keepOpenOnly(edits, ["a", "b", "gone"].map((id) => ({ id, status: "proposed" }))), edits);
});
