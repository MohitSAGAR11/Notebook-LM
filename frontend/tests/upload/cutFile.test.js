import { test } from "node:test";
import assert from "node:assert/strict";
import { chunkSections, sha256 } from "../../../backend/src/ingest/chunker.js";
import { extractSections } from "../../../backend/src/ingest/extract.js";
import { hashPassages, roomFor } from "../../../backend/src/shared/passages.js";
import { cutFile } from "../../src/upload/cutFile.js";

const sentences = Array.from({ length: 200 }, (_, i) => `Sentence ${i} says “naïve” things about 東京 and 🐢 number ${i * 7}.`);
const book = `# One\n\n${sentences.slice(0, 120).join(" ")}\n\n## Two\n\n${sentences.slice(120).join("\n\n")}`;

test("the browser cuts a file exactly as the server does", async () => {
  const { passages, contentHash, room } = await cutFile({ file: new Blob([book]), isMarkdown: true, maxCharacters: 1e6 });
  const sections = await extractSections({ buffer: Buffer.from(book), fileName: "book.md" });
  const expected = chunkSections(sections).map(({ heading, page, text }) => ({ heading, page, text }));
  assert.ok(passages.length > 10);
  assert.deepEqual(passages, expected);
  assert.equal(contentHash, hashPassages(expected, sha256));
  assert.equal(room, roomFor(expected));
});

test("the pages of a PDF are cut without a file", async () => {
  const { passages } = await cutFile({ sections: [{ heading: null, page: 3, text: "Page three." }] });
  assert.deepEqual(passages, [{ heading: null, page: 3, text: "Page three." }]);
});

test("a file that was moved or changed on disk says so", async () => {
  const gone = { arrayBuffer: () => Promise.reject(new DOMException("Gone", "NotReadableError")) };
  await assert.rejects(cutFile({ file: gone, maxCharacters: 10 }), { name: "FileProblem", code: "unreadable" });
});

test("a file that is no text says so", async () => {
  await assert.rejects(cutFile({ file: new Blob([Uint8Array.of(1, 0, 2)]), maxCharacters: 10 }), { name: "FileProblem", code: "not_text" });
});
