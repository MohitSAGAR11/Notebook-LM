import { Worker } from "node:worker_threads";
import { badRequest, HttpError } from "../lib/errors.js";
import {
  MAX_CHARACTERS,
  MEMORY_RESERVE_MB,
  PDF_MAX_HEAP_MB,
  PDF_MAX_MEMORY_MB,
  PDF_MAX_PAGES,
  PDF_TIMEOUT_MS,
  tooMuchText,
} from "./limits.js";

const WORKER = new URL("./pdfWorker.js", import.meta.url);
const YOUNG_HEAP_MB = 16;
const MEMORY_CHECK_MS = 50;
const MEGABYTE = 1024 * 1024;

/** On the errors that depend on how busy the server is, so another try may work. */
export const PDF_TOO_COSTLY = "pdf_too_costly";

const tooComplex = (message, options) => new HttpError(422, message, options);
const tooCostly = (message) => tooComplex(message, { code: PDF_TOO_COSTLY });
const ERRORS = Object.freeze({
  locked: () => badRequest("That PDF is locked with a password. Remove the password and try again."),
  damaged: () => badRequest("That PDF couldn't be read. It may be damaged. Try exporting it again."),
  maxPages: ({ maxPages }) => tooComplex(`That PDF has more than ${maxPages} pages. Split it into smaller files.`),
  maxCharacters: ({ maxCharacters }) => tooMuchText(maxCharacters),
  timeout: () => tooCostly("That PDF takes too long to read. Split it into smaller files, or export it again."),
  memory: () => tooCostly("That PDF needs too much memory to read. Split it into smaller files, or export it again."),
});

let lastRead = Promise.resolve();

/**
 * Text of each page that has any. A PDF can be built to run for hours or to
 * unpack to gigabytes, so it is read in a separate thread that is stopped when
 * it takes too long or too much memory. One at a time for the whole server.
 * @param {Buffer} buffer
 * @param {{ maxPages?: number, maxCharacters?: number, timeoutMs?: number }} [limits]
 * @returns {Promise<{ page: number, text: string }[]>}
 */
export function readPdfPages(
  buffer,
  { maxPages = PDF_MAX_PAGES, maxCharacters = MAX_CHARACTERS, timeoutMs = PDF_TIMEOUT_MS } = {},
) {
  const read = lastRead.then(() => readInThread(buffer, { maxPages, maxCharacters, timeoutMs }));
  lastRead = read.catch(() => {}); // the caller gets the error; the next file only waits for the end
  return read;
}

async function readInThread(buffer, limits) {
  const ceiling = memoryCeiling();
  const worker = startWorker(buffer, limits);
  let timers = [];
  try {
    const { pages, problem, detail } = await new Promise((resolve) => {
      const stopFor = (reason) => resolve({ problem: reason });
      const checkMemory = () => {
        if (process.memoryUsage.rss() > ceiling) stopFor("memory");
      };
      timers = [setTimeout(stopFor, limits.timeoutMs, "timeout"), setInterval(checkMemory, MEMORY_CHECK_MS)];
      worker.once("message", resolve);
      worker.once("error", (err) => resolve(crashed(err)));
      worker.once("exit", () => resolve({ problem: "damaged", detail: "the thread stopped without an answer" }));
    });
    if (pages) return pages;
    if (problem !== "locked") console.warn(`[ingest] pdf not read (${problem})${detail ? `: ${detail}` : ""}`);
    throw ERRORS[problem](limits);
  } finally {
    timers.forEach(clearInterval);
    await worker.terminate();
  }
}

/** The process size at which to stop: a fixed allowance, or less when the container is nearly full. */
function memoryCeiling() {
  const allowance = process.memoryUsage.rss() + PDF_MAX_MEMORY_MB * MEGABYTE;
  const containerLimit = process.constrainedMemory(); // 0 when there is none
  if (!containerLimit) return allowance;
  return Math.min(allowance, containerLimit - MEMORY_RESERVE_MB * MEGABYTE);
}

function startWorker(buffer, { maxPages, maxCharacters }) {
  const data = new Uint8Array(buffer); // a copy, because the thread takes the bytes over
  return new Worker(WORKER, {
    workerData: { data, limits: { maxPages, maxCharacters } },
    transferList: [data.buffer],
    env: {}, // the thread reads untrusted files, so it gets no keys
    resourceLimits: { maxOldGenerationSizeMb: PDF_MAX_HEAP_MB, maxYoungGenerationSizeMb: YOUNG_HEAP_MB },
  });
}

function crashed(err) {
  const problem = err.code === "ERR_WORKER_OUT_OF_MEMORY" ? "memory" : "damaged";
  return { problem, detail: `${err.name}: ${err.message}` };
}
