import { test } from "node:test";
import assert from "node:assert/strict";
import { canSendAgain, formatBytes, readChatReply, validateFile } from "../../src/lib/api.js";

const MB = 1024 * 1024;
const limits = { maxBytes: 2000 * MB, extensions: [".pdf", ".txt", ".md"] };
const file = (name, size = 10) => ({ name, size });

test("accepts the allowed types whatever the case", () => {
  assert.equal(validateFile(file("Policy.PDF"), limits), null);
  assert.equal(validateFile(file("notes.md"), limits), null);
});

test("explains what is wrong with a file before sending it", () => {
  assert.match(validateFile(file("a.docx"), limits), /\.pdf, \.txt and \.md/);
  assert.equal(validateFile(file("book.pdf", 1900 * MB), limits), null);
  assert.match(validateFile(file("a.pdf", 2600 * MB), limits), /is 2\.5 GB\. The limit is 2 GB/);
  assert.match(validateFile(file("a.pdf", 0), limits), /empty/);
});

test("formats sizes", () => {
  assert.equal(formatBytes(900), "900 B");
  assert.equal(formatBytes(10 * 1024 * 1024), "10 MB");
  assert.equal(formatBytes(1.5 * MB), "1.5 MB");
  assert.equal(formatBytes(1023 * MB), "1023 MB");
  assert.equal(formatBytes(2000 * MB), "2 GB");
});

test("a reply without its optional parts is still safe to draw", () => {
  const reply = readChatReply({ status: "answered", answer: "Yes." });
  assert.deepEqual(reply.citations, []);
  assert.deepEqual(reply.conflicts, []);
  assert.equal(reply.trace, null);
});

test("an unknown reply is an error, never a blank answer", () => {
  assert.throws(() => readChatReply({ status: "maybe", answer: "Yes." }), /understand/);
  assert.throws(() => readChatReply({ status: "answered" }), /understand/);
});

test("offers to send a file again only when that could help", () => {
  assert.equal(canSendAgain({ status: 0 }), true);
  assert.equal(canSendAgain({ status: 503 }), true);
  assert.equal(canSendAgain({ status: 408 }), true);
  assert.equal(canSendAgain({ status: 429, code: "upload_busy" }), true);
  assert.equal(canSendAgain({ status: 409, code: "upload_limit" }), false);
  assert.equal(canSendAgain({ status: 400 }), false);
});
