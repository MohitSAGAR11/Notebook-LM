import { HttpError } from "../lib/errors.js";

const CHARACTERS_PER_PAGE = 2_000;

/** The most text read from one file, about 1,000 pages. Uploads ask for less. */
export const MAX_CHARACTERS = 2_000_000;

/**
 * What reading one PDF may cost. A few hundred KB can unpack to gigabytes or
 * loop for hours, and the server has 512 MB and a tenth of a processor.
 */
export const PDF_MAX_PAGES = 1_000;
export const PDF_TIMEOUT_MS = 120_000; // on that server 20 pages took 16 s and 194 pages 49 s
export const PDF_MAX_HEAP_MB = 128;
export const PDF_MAX_MEMORY_MB = 150; // heap plus unpacked data, which the heap limit doesn't count
export const MEMORY_RESERVE_MB = 50; // always left free, however little a PDF has used so far

export const TOO_MUCH_TEXT = "too_much_text";
export const tooMuchText = (maxCharacters) =>
  new HttpError(
    422,
    `That file has more text than this server can read, about ${Math.round(maxCharacters / CHARACTERS_PER_PAGE)} pages. Split it into smaller files.`,
    { code: TOO_MUCH_TEXT },
  );
