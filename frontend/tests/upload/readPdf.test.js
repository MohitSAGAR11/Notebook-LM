import { test } from "node:test";
import assert from "node:assert/strict";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { makePdf } from "../../../backend/tests/ingest/pdf-fixture.js";
import { readPdf } from "../../src/upload/readPdf.js";

const LIMITS = { maxCharacters: 1e6 };
const fileOf = (bytes) => new File([bytes], "book.pdf");
const read = (file, options = {}) => readPdf(file, { pdfjs, ...LIMITS, ...options });
const problem = (code) => ({ name: "FileProblem", code });

test("a PDF is read part by part, page by page", async () => {
  const pages = Array.from({ length: 40 }, (_, i) => Array.from({ length: 45 }, (_, k) => `Page ${i + 1} line ${k} ${"text ".repeat(12)}`));
  const file = fileOf(makePdf(pages));
  const parts = [];
  const { slice } = file;
  file.slice = (begin, end) => {
    parts.push(end - begin);
    return slice.call(file, begin, end);
  };
  const seen = [];
  const sections = await read(file, { onPage: (page, count) => seen.push([page, count]) });
  assert.equal(sections.length, 40);
  assert.deepEqual([sections[39].heading, sections[39].page], [null, 40]);
  assert.match(sections[39].text, /^Page 40 line 0 text/);
  assert.deepEqual([seen[0], seen.at(-1)], [[1, 40], [40, 40]]);
  assert.ok(parts.length > 0 && Math.max(...parts) <= 2 * 256 * 1024, "never the whole file at once");
});

test("a PDF that can't be used says why", async () => {
  await assert.rejects(read(fileOf(makePdf([["Secret."]], { isLocked: true }))), problem("locked"));
  await assert.rejects(read(fileOf("This is no PDF at all.")), problem("damaged"));
  await assert.rejects(read(fileOf(makePdf([[], []]))), problem("no_text"));
  await assert.rejects(read(fileOf(makePdf([["Far too long for this."]])), { maxCharacters: 5 }), problem("too_much_text"));
});

test("a file that was moved or changed on disk ends the reading instead of hanging", async () => {
  const file = fileOf(makePdf([["Some text."]]));
  file.slice = () => ({ arrayBuffer: () => Promise.reject(new DOMException("Gone", "NotReadableError")) });
  await assert.rejects(read(file), problem("unreadable"));
});

test("reading stops when the person cancels", async () => {
  const controller = new AbortController();
  const pages = Array.from({ length: 30 }, (_, i) => [`Page ${i}.`]);
  let last = 0;
  const onPage = (page) => {
    last = page;
    if (page === 3) controller.abort();
  };
  await assert.rejects(read(fileOf(makePdf(pages)), { signal: controller.signal, onPage }), { name: "AbortError" });
  assert.ok(last <= 4, `went on to page ${last}`);
  await assert.rejects(read(fileOf(makePdf(pages)), { signal: AbortSignal.abort() }), { name: "AbortError" });
});
