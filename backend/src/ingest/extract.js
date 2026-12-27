import { extname } from "node:path";
import { badRequest } from "../lib/errors.js";
import { FileProblem } from "../shared/fileProblems.js";
import { readTextFile } from "../shared/textFile.js";
import { MAX_CHARACTERS, TOO_MUCH_TEXT, tooMuchText } from "./limits.js";
import { readPdfPages } from "./pdf.js";

/** File types people can upload. */
export const EXTENSIONS = Object.freeze([".pdf", ".md", ".txt"]);

const KIND_BY_EXTENSION = Object.freeze({ ".pdf": "pdf", ".md": "markdown", ".markdown": "markdown", ".txt": "text" });
const KIND_BY_MIME = Object.freeze({
  "application/pdf": "pdf",
  "text/markdown": "markdown",
  "text/x-markdown": "markdown",
  "text/plain": "text",
});

/**
 * Turn a file into sections of text.
 * @param {{ buffer: Buffer, mimeType?: string, fileName?: string, maxCharacters?: number }} file
 * @returns {Promise<{ heading: string | null, page: number | null, text: string }[]>}
 */
export async function extractSections({ buffer, mimeType = "", fileName = "", maxCharacters = MAX_CHARACTERS }) {
  const kind = kindOf(mimeType, fileName);
  if (!kind) throw badRequest("That file type isn't supported. Use a PDF, Markdown or plain text file.");
  if (buffer.length === 0) throw badRequest(new FileProblem("empty").message);

  if (kind === "pdf") return pdfSections(buffer, maxCharacters);
  try {
    return readTextFile(buffer, { isMarkdown: kind === "markdown", maxCharacters });
  } catch (err) {
    if (!(err instanceof FileProblem)) throw err;
    throw err.code === TOO_MUCH_TEXT ? tooMuchText(maxCharacters) : badRequest(err.message);
  }
}

/** MIME type first: a Google Doc called "Handbook.pdf" arrives as exported markdown. */
function kindOf(mimeType, fileName) {
  const byName = KIND_BY_EXTENSION[extname(fileName).toLowerCase()];
  const byMime = KIND_BY_MIME[(mimeType ?? "").split(";")[0].trim().toLowerCase()];
  if (byMime === "text" && byName === "markdown") return "markdown"; // some systems call .md plain text
  return byMime ?? byName;
}

async function pdfSections(buffer, maxCharacters) {
  const pages = await readPdfPages(buffer, { maxCharacters });
  if (pages.length === 0) {
    throw badRequest(new FileProblem("no_text").message);
  }
  return pages.map(({ page, text }) => ({ heading: null, page, text }));
}
