import assert from "node:assert/strict";
import { test } from "node:test";
import { readPages } from "../../src/shared/pdfPages.js";

const LIMITS = { maxPages: 10, maxCharacters: 1000 };

/** What pdf.js hands over for pages with these lines. */
const pdfWith = (...pages) => ({
  numPages: pages.length,
  getPage: async (number) => ({
    streamTextContent: () =>
      new Blob([]).stream().pipeThrough(
        new TransformStream({
          flush: (out) => out.enqueue({ items: pages[number - 1].map((str, i) => ({ str, hasEOL: true, transform: [1, 0, 0, 1, 72, 700 - i * 14] })) }),
        }),
      ),
    cleanup() {},
  }),
});

test("a page with nothing but characters that can't be shown counts as empty", async () => {
  // Some PDFs carry fonts that don't say which letters their shapes stand for.
  const pages = await readPages(pdfWith(["\u0000\u0000", "\u0000"], ["A \u0000real line."]), LIMITS);
  assert.deepEqual(pages, [{ page: 2, text: "A real line." }]);
});
