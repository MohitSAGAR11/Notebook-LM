import { badRequest } from "../lib/errors.js";

// A gap this much taller than the page's usual line spacing starts a paragraph.
const PARAGRAPH_GAP = 1.4;

/**
 * Text of each page that has any. PDFs store positioned lines, not paragraphs,
 * so paragraphs are recovered from the vertical gaps.
 * @param {Buffer} buffer
 * @returns {Promise<{ page: number, text: string }[]>}
 */
export async function readPdfPages(buffer) {
  // Imported on first use: loading the library takes long enough to delay startup on a small server.
  const { getDocument, VerbosityLevel } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // pdfjs takes ownership of the bytes it is given, so hand it a copy.
  const task = getDocument({ data: new Uint8Array(buffer), verbosity: VerbosityLevel.ERRORS });
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const { items } = await page.getTextContent();
      page.cleanup(); // keeps memory flat on long files
      const text = joinLines(toLines(items)).trim();
      if (text) pages.push({ page: number, text });
    }
    return pages;
  } catch (err) {
    throw toReadableError(err);
  } finally {
    await task.destroy();
  }
}

function toReadableError(err) {
  if (err.name === "PasswordException") {
    return badRequest("That PDF is locked with a password. Remove the password and try again.", { cause: err });
  }
  console.warn(`[ingest] pdf could not be read: ${err.name}: ${err.message}`);
  return badRequest("That PDF couldn't be read. It may be damaged. Try exporting it again.", { cause: err });
}

/** @returns {{ text: string, y: number }[]} */
function toLines(items) {
  const lines = [];
  let parts = [];
  for (const item of items) {
    if (!("str" in item)) continue; // marked-content tags carry no text
    parts = [...parts, item];
    if (item.hasEOL) {
      lines.push(toLine(parts));
      parts = [];
    }
  }
  return [...lines, toLine(parts)].filter((line) => line.text);
}

function toLine(parts) {
  const visible = parts.find((part) => part.str.trim());
  return { text: parts.map((part) => part.str).join("").trim(), y: visible?.transform[5] ?? 0 };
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
