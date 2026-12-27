import assert from "node:assert/strict";
import { test } from "node:test";
import { readPdfPages } from "../../src/ingest/pdf.js";
import { pdfFullOfLines, pdfFullOfText, pdfThatNeverEnds, pdfWithHugeFont } from "./hostile-pdf.js";
import { makePdf } from "./pdf-fixture.js";

const MB = 1024 * 1024;
const MAX_STALL_MS = 1500; // ordinary garbage collection and a busy test machine, not PDF parsing

/** Runs `work`, and reports how long the server would have been unable to answer anyone. */
async function watched(work) {
  const startRss = process.memoryUsage.rss();
  const startedAt = performance.now();
  let [last, stall, peak] = [startedAt, 0, 0];
  const timer = setInterval(() => {
    stall = Math.max(stall, performance.now() - last);
    last = performance.now();
    peak = Math.max(peak, process.memoryUsage.rss() - startRss);
  }, 10);
  const outcome = await work().then((pages) => ({ pages }), (error) => ({ error }));
  clearInterval(timer);
  return { ...outcome, ms: performance.now() - startedAt, stall: Math.max(stall, performance.now() - last), peakMb: peak / MB };
}

function assertRefused({ error, stall }, pattern) {
  assert.equal(error?.name, "HttpError", String(error));
  assert.equal(error.status, 422);
  assert.match(error.message, pattern);
  assert.ok(stall < MAX_STALL_MS, `the event loop was blocked for ${Math.round(stall)} ms`);
}

const readEndless = (timeoutMs) => readPdfPages(pdfThatNeverEnds(), { timeoutMs, maxCharacters: Infinity });
const hello = () => makePdf([["Hello there."]]);
const HELLO_PAGES = [{ page: 1, text: "Hello there." }];

test("an ordinary 20-page PDF is read completely", async () => {
  const lines = Array.from({ length: 45 }, (_, i) => `Line ${i + 1} says that everyone gets twenty-five days of paid leave a year.`);
  const { pages, error, stall } = await watched(() => readPdfPages(makePdf(Array.from({ length: 20 }, () => lines))));
  assert.equal(error, undefined);
  assert.deepEqual(pages.map(({ page }) => page), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.ok(pages.every(({ text }) => text === lines.join("\n")));
  assert.ok(stall < MAX_STALL_MS, `the event loop was blocked for ${Math.round(stall)} ms`);
});

test("a small file that unpacks to millions of characters stops at the limit", async (t) => {
  const pdf = pdfFullOfText(40_000_000);
  assert.ok(pdf.length < MB / 2, `the file is ${pdf.length} bytes`);
  const result = await watched(() => readPdfPages(pdf, { maxCharacters: 500_000 }));
  t.diagnostic(`${Math.round(result.ms)} ms, +${Math.round(result.peakMb)} MB, stall ${Math.round(result.stall)} ms`);
  assertRefused(result, /more text than.*about 250 pages/i);
});

test("tens of thousands of lines on one page are read in reasonable time", async (t) => {
  const { pages, error, ms, stall } = await watched(() => readPdfPages(pdfFullOfLines(60_000)));
  t.diagnostic(`${Math.round(ms)} ms, stall ${Math.round(stall)} ms`);
  assert.equal(error, undefined);
  assert.equal(pages[0].text.replace(/\s/g, "").length, 60_000);
  assert.ok(ms < 30_000, `took ${Math.round(ms)} ms`);
});

test("a PDF with too many pages is refused before any is read", async () => {
  const pdf = makePdf([["one"], ["two"], ["three"]]);
  assertRefused(await watched(() => readPdfPages(pdf, { maxPages: 2 })), /more than 2 pages/i);
  assert.equal((await readPdfPages(pdf, { maxPages: 3 })).length, 3);
});

test("a PDF that never finishes is stopped, and the next one is read", async () => {
  const stopped = await watched(() => readEndless(3000));
  assertRefused(stopped, /too long to read/i);
  assert.ok(stopped.ms < 10_000, `stopped after ${Math.round(stopped.ms)} ms`);
  assert.deepEqual(await readPdfPages(hello()), HELLO_PAGES);
});

test("a PDF that unpacks to a gigabyte is stopped before it fills the server's memory", async (t) => {
  const pdf = pdfWithHugeFont(1000 * MB);
  assert.ok(pdf.length < 2 * MB, `the file is ${pdf.length} bytes`);
  const result = await watched(() => readPdfPages(pdf));
  t.diagnostic(`${Math.round(result.ms)} ms, +${Math.round(result.peakMb)} MB`);
  assertRefused(result, /too much memory/i);
  assert.ok(result.peakMb < 400, `grew by ${Math.round(result.peakMb)} MB`);
  assert.deepEqual(await readPdfPages(hello()), HELLO_PAGES);
});

test("only one PDF is read at a time, and a failure doesn't hold up the queue", async () => {
  const finished = [];
  const track = (name, promise) => promise.then(() => finished.push(name), () => finished.push(`${name} failed`));
  await Promise.all([
    track("endless", readEndless(2500)),
    track("broken", readPdfPages(Buffer.from("not a pdf"))),
    track("hello", readPdfPages(hello())),
  ]);
  assert.deepEqual(finished, ["endless failed", "broken failed", "hello"]);
});
