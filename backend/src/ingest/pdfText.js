import { getDocument, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";

// A gap this much taller than the page's usual line spacing starts a paragraph.
const PARAGRAPH_GAP = 1.4;

/** A limit was reached. `limit` is the name of the option that set it. */
export class PdfLimitError extends Error {
  constructor(limit) {
    super(`The PDF went over ${limit}.`);
    this.name = "PdfLimitError";
    this.limit = limit;
  }
}

/**
 * Text of each page that has any. PDFs store positioned lines, not paragraphs,
 * so paragraphs are recovered from the vertical gaps. Slow and memory hungry on
 * a hostile file, and it cleans nothing up, so it only runs in a thread that is
 * stopped as soon as it answers: see pdf.js.
 * @param {Uint8Array} data pdfjs takes these bytes over
 * @param {{ maxPages: number, maxCharacters: number }} limits
 * @returns {Promise<{ page: number, text: string }[]>}
 */
export async function readPages(data, { maxPages, maxCharacters }) {
  const pdf = await getDocument({ data, verbosity: VerbosityLevel.ERRORS }).promise;
  if (pdf.numPages > maxPages) throw new PdfLimitError("maxPages");
  const pages = [];
  let left = maxCharacters;
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number);
    const { lines, characters } = await readLines(page, left);
    page.cleanup(); // keeps memory flat on long files
    left -= characters;
    const text = joinLines(lines).trim();
    if (text) pages.push({ page: number, text });
  }
  return pages;
}

/**
 * The lines of one page. Read in pieces, so that a page with far too much text
 * is given up on part-way instead of being held in memory first.
 */
async function readLines(page, maxCharacters) {
  const lines = [];
  let line = { text: "", y: null };
  let characters = 0;
  const endLine = () => {
    const text = line.text.trim();
    if (text) lines.push({ text, y: line.y });
    line = { text: "", y: null };
  };
  // Not cancelled when we stop early: pdfjs would write to the closed stream, and
  // that error could beat the real reason out of the thread.
  for await (const { items } of page.streamTextContent().values({ preventCancel: true })) {
    for (const item of items) {
      if (!("str" in item)) continue; // marked-content tags carry no text
      characters += item.str.length;
      if (characters > maxCharacters) throw new PdfLimitError("maxCharacters");
      line = { text: line.text + item.str, y: line.y ?? (item.str.trim() ? item.transform[5] : null) };
      if (item.hasEOL) endLine();
    }
  }
  endLine();
  return { lines, characters };
}

function joinLines(lines) {
  const gaps = lines.slice(1).map((line, i) => lines[i].y - line.y);
  const downward = gaps.filter((gap) => gap > 0).sort((a, b) => a - b);
  const usual = downward[Math.floor(downward.length / 4)] ?? Infinity;
  return lines.reduce((text, line, i) => {
    if (i === 0) return line.text;
    return `${text}${gaps[i - 1] > usual * PARAGRAPH_GAP ? "\n\n" : "\n"}${line.text}`;
  }, "");
}
