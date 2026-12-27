import { FileProblem } from "./fileProblems.js";
import { splitMarkdown, withoutImages } from "./markdown.js";

const NUL = "\u0000";

/**
 * Sections of a text or Markdown file.
 * @param {Uint8Array} bytes
 * @param {{ isMarkdown?: boolean, maxCharacters: number }} options
 * @returns {{ heading: string | null, page: null, text: string }[]}
 * @throws {FileProblem}
 */
export function readTextFile(bytes, { isMarkdown = false, maxCharacters }) {
  const decoded = decode(bytes);
  if (decoded.includes(NUL)) throw new FileProblem("not_text");
  const text = isMarkdown ? withoutImages(decoded) : decoded.trim();
  // Checked before splitting: millions of tiny headings take over a gigabyte once split.
  if (text.length > maxCharacters) throw new FileProblem("too_much_text");
  const sections = isMarkdown ? splitMarkdown(text) : [{ heading: null, page: null, text }];
  if (!sections.some((section) => section.text)) throw new FileProblem("empty");
  return sections;
}

/** UTF-8 unless the bytes say otherwise; older Windows files are often neither UTF-8 nor marked. */
function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
