import { getDocument, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";
import { readPages } from "../shared/pdfPages.js";

/**
 * Text of each page that has any. Slow and memory hungry on a hostile file, and
 * it cleans nothing up, so it only runs in a thread that is stopped as soon as
 * it answers: see pdf.js.
 * @param {Uint8Array} data pdfjs takes these bytes over
 * @param {{ maxPages: number, maxCharacters: number }} limits
 */
export async function readPdf(data, limits) {
  return readPages(await getDocument({ data, verbosity: VerbosityLevel.ERRORS }).promise, limits);
}
