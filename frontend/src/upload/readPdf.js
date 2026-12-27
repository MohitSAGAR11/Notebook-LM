import { FileProblem } from "../../../backend/src/shared/fileProblems.js";
import { readPages } from "../../../backend/src/shared/pdfPages.js";

const PART_BYTES = 256 * 1024;

/**
 * The text of each page of a PDF. The file is handed over in parts, as the
 * reader asks for them: most of a large book is pictures nobody needs here.
 * @param {File} file
 * @param {{ pdfjs: typeof import("pdfjs-dist"), port?: Worker, maxCharacters: number, signal?: AbortSignal, onPage?: (page: number, count: number) => void }} options
 *   `port` is the thread that does the reading. Its owner has to end it, which also ends whatever still runs in there
 * @returns {Promise<import("../../../backend/src/shared/passages.js").Passage[]>}
 */
export async function readPdf(file, { pdfjs, port, maxCharacters, signal, onPage = () => {} }) {
  signal?.throwIfAborted();
  let stop;
  const stopped = new Promise((_, reject) => {
    stop = reject;
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

  const loading = pdfjs.getDocument({
    range: openParts(pdfjs, file, stop),
    worker: port && new pdfjs.PDFWorker({ port }),
    rangeChunkSize: PART_BYTES,
    disableAutoFetch: true, // otherwise it goes on to fetch the rest
    disableStream: true,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });
  try {
    const eachPage = (page, count) => {
      signal?.throwIfAborted();
      onPage(page, count);
    };
    const limits = { maxPages: Infinity, maxCharacters, onPage: eachPage };
    const reading = loading.promise.then((pdf) => readPages(pdf, limits));
    const pages = await Promise.race([reading, stopped]);
    if (pages.length === 0) throw new FileProblem("no_text");
    return pages.map(({ page, text }) => ({ heading: null, page, text }));
  } catch (err) {
    throw toProblem(err);
  }
}

/** Without `onProblem`, a file that has gone from the disk would keep the reader waiting for ever. */
function openParts(pdfjs, file, onProblem) {
  const parts = new pdfjs.PDFDataRangeTransport(file.size, null);
  parts.requestDataRange = (begin, end) => {
    file
      .slice(begin, end)
      .arrayBuffer()
      .then((buffer) => parts.onDataRange(begin, new Uint8Array(buffer)))
      .catch((cause) => onProblem(new FileProblem("unreadable", { cause })));
  };
  return parts;
}

function toProblem(err) {
  if (err instanceof FileProblem || err.name === "AbortError") return err;
  if (err.name === "PasswordException") return new FileProblem("locked", { cause: err });
  const isMemory = err instanceof RangeError || /allocation|out of memory/i.test(err.message);
  return new FileProblem(isMemory ? "no_memory" : "damaged", { cause: err });
}
