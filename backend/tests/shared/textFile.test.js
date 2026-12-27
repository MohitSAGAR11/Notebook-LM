import assert from "node:assert/strict";
import { test } from "node:test";
import { FileProblem } from "../../src/shared/fileProblems.js";
import { readTextFile } from "../../src/shared/textFile.js";

const bytes = (text) => new TextEncoder().encode(text);
const read = (content, options = {}) =>
  readTextFile(typeof content === "string" ? bytes(content) : new Uint8Array(content), { maxCharacters: 1000, ...options });
const problem = (code) => (err) => err instanceof FileProblem && err.code === code && err.message.length > 10;

test("plain text is one section and Markdown is split on its headings", () => {
  assert.deepEqual(read("\uFEFF# Not a heading\n"), [{ heading: null, page: null, text: "# Not a heading" }]);
  assert.deepEqual(read("# Travel\n\n## Meals\nUp to $40.", { isMarkdown: true }), [
    { heading: "Travel > Meals", page: null, text: "Up to $40." },
  ]);
});

test("older encodings are read without being marked as such", () => {
  assert.equal(read([0x43, 0x61, 0x66, 0xe9])[0].text, "Café");
  assert.equal(read([0xff, 0xfe, 0x4f, 0x00, 0x4b, 0x00])[0].text, "OK");
  assert.equal(read([0xfe, 0xff, 0x00, 0x4f, 0x00, 0x4b])[0].text, "OK");
});

test("a file with nothing usable in it says why", () => {
  assert.throws(() => read(" \n "), problem("empty"));
  assert.throws(() => read("# \n\n", { isMarkdown: true, maxCharacters: 3 }), problem("too_much_text"));
  assert.throws(() => read([1, 0, 2, 0]), problem("not_text"));
  assert.throws(() => read("word ".repeat(300)), problem("too_much_text"));
});
