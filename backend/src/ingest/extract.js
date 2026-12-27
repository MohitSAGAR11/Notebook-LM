import { isUtf8 } from "node:buffer";
import { extname } from "node:path";
import { badRequest } from "../lib/errors.js";
import { MAX_CHARACTERS, tooMuchText } from "./limits.js";
import { splitMarkdown, withoutImages } from "./markdown.js";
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
const NUL = "\u0000";

/**
 * Turn a file into sections of text.
 * @param {{ buffer: Buffer, mimeType?: string, fileName?: string, maxCharacters?: number }} file
 * @returns {Promise<{ heading: string | null, page: number | null, text: string }[]>}
 */
export async function extractSections({ buffer, mimeType = "", fileName = "", maxCharacters = MAX_CHARACTERS }) {
  const kind = kindOf(mimeType, fileName);
  if (!kind) throw badRequest("That file type isn't supported. Use a PDF, Markdown or plain text file.");
  if (buffer.length === 0) throw badRequest("That file is empty.");

  if (kind === "pdf") return pdfSections(buffer, maxCharacters);
  const decoded = decodeText(buffer);
  const text = kind === "markdown" ? withoutImages(decoded) : decoded.trim();
  // Checked before splitting: millions of tiny headings take over a gigabyte once split.
  if (text.length > maxCharacters) throw tooMuchText(maxCharacters);
  const sections = kind === "markdown" ? splitMarkdown(text) : [{ heading: null, page: null, text }];
  if (!sections.some((section) => section.text)) throw badRequest("That file is empty.");
  return sections;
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
    throw badRequest("That PDF has no text in it. If it's a scan, run text recognition (OCR) on it first.");
  }
  return pages.map(({ page, text }) => ({ heading: null, page, text }));
}

function decodeText(buffer) {
  const text = decoderFor(buffer).decode(buffer);
  if (text.includes(NUL)) throw badRequest("That isn't a text file, even though its name says so.");
  return text;
}

/** UTF-8 unless the bytes say otherwise; older Windows files are often neither UTF-8 nor marked. */
function decoderFor(buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder("utf-16le");
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder("utf-16be");
  return new TextDecoder(isUtf8(buffer) ? "utf-8" : "windows-1252");
}
