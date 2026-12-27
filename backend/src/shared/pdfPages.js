import { FileProblem } from "./fileProblems.js";

// A gap this much taller than the page's usual line spacing starts a paragraph.
const PARAGRAPH_GAP = 1.4;
const NUL = "\u0000"; // stands for shapes whose letter the PDF doesn't tell

/**
 * Text of each page that has any. PDFs store positioned lines, not paragraphs,
 * so paragraphs are recovered from the vertical gaps.
 * @param {import("pdfjs-dist").PDFDocumentProxy} pdf
 * @param {{ maxPages: number, maxCharacters: number, onPage?: (number: number, count: number) => void }} options
 *   `onPage` runs before each page, and stops the reading when it throws
 * @returns {Promise<{ page: number, text: string }[]>}
 * @throws {FileProblem}
 */
export async function readPages(pdf, { maxPages, maxCharacters, onPage = () => {} }) {
  if (pdf.numPages > maxPages) throw new FileProblem("too_many_pages");
  const pages = [];
  let left = maxCharacters;
  for (let number = 1; number <= pdf.numPages; number++) {
    onPage(number, pdf.numPages);
    const page = await pdf.getPage(number);
    const { lines, characters } = await readLines(page, left);
    page.cleanup(); // keeps memory flat on long files
    left -= characters;
    const text = joinLines(lines).replaceAll(NUL, "").trim();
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
  // that error could beat the real reason out of its thread.
  const reader = page.streamTextContent().getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    for (const item of part.value.items) {
      if (!("str" in item)) continue; // marked-content tags carry no text
      characters += item.str.length;
      if (characters > maxCharacters) throw new FileProblem("too_much_text");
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
