/**
 * Splits sections into passages that survive edits.
 *
 * A passage is one contiguous slice of a section: a body, plus up to 150
 * characters of the text before it, so a fact that straddles a cut is whole in
 * at least one passage. Sections are never merged, however small: the heading is
 * part of the passage, and merging would let an edit in one section change its
 * neighbour's hash.
 */
export const PASSAGE_LIMITS = Object.freeze({ max: 1000, overlap: 150 });

const CUT_MARK = "…"; // shows the reader that a repeated sentence starts part-way through
const MAX_BODY = PASSAGE_LIMITS.max - PASSAGE_LIMITS.overlap - CUT_MARK.length;
const MIN_BODY = 500; // with MAX_BODY this averages about 800 characters including overlap
const MIN_TAIL = 200; // avoid ending a section on a scrap, when there is a choice
const ORDINARY_PASSAGE_BYTES = 1_200; // no passage of an English book has more, with its heading

const encoder = new TextEncoder();
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
// A single newline is a line wrap, unless the next line is a list item, quote or table row.
const LINE_WRAP = /\n(?!\s*(?:[-*+•|>]|\d+[.)]\s))/g;

const tidy = (text) => text.replace(/\u0000/g, "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n");

/** @typedef {{ heading: string | null, page: number | null, text: string }} Passage */

/**
 * @param {Passage[]} sections
 * @param {(text: string) => string} sha256 in hex. Passed in, because Node and the browser each have their own
 * @returns {Passage[]}
 */
export function cutSections(sections, sha256) {
  return sections.flatMap(({ heading, page, text }) => {
    const cleanHeading = tidy(heading ?? "").trim() || null;
    return sliceSection(tidy(text), sha256).map((slice) => ({ heading: cleanHeading, page: page ?? null, text: slice }));
  });
}

/** Tells whether a passage is stored already. @param {Pick<Passage, "heading" | "text">} passage */
export const hashPassage = ({ heading, text }, sha256) => sha256(JSON.stringify([heading, text]));

/**
 * Tells whether a whole file is stored already, whatever its name.
 * @param {(Passage & { hash?: string })[]} passages with the hash of each, where that is known
 */
export const hashPassages = (passages, sha256) =>
  sha256(passages.map((passage) => `${passage.hash ?? hashPassage(passage, sha256)}:${passage.page ?? ""}\n`).join(""));

/**
 * How much room passages take in the database, counted in ordinary ones. Each
 * stores a vector, however short it is; long headings, and scripts that need
 * three bytes for a letter, take more than that.
 * @param {Pick<Passage, "heading" | "text">[]} passages
 */
export function roomFor(passages) {
  const bytes = passages.reduce((sum, { heading, text }) => sum + sizeOf(heading ?? "") + sizeOf(text), 0);
  return Math.max(passages.length, Math.ceil(bytes / ORDINARY_PASSAGE_BYTES));
}

const sizeOf = (text) => encoder.encode(text).length;

/** What a passage's vector is made from. The heading says what it is about, so it is part of its meaning. */
export const textToEmbed = ({ heading, text }) => (heading ? `${heading}\n${text}` : text).replace(/\s+/g, " ").trim();

/** @typedef {{ start: number, end: number, startsParagraph: boolean }} Unit a sentence, as offsets into the section */

function sliceSection(text, sha256) {
  const whole = text.trim();
  if (whole.length <= MAX_BODY) return whole ? [whole] : [];

  const units = splitUnits(text);
  const slices = [];
  for (let first = 0; first < units.length; ) {
    const next = chooseCut(text, units, first, sha256);
    const overlap = first === 0 ? { start: units[first].start, mark: "" } : overlapBefore(text, units, first);
    slices.push(overlap.mark + text.slice(overlap.start, units[next - 1].end));
    first = next;
  }
  return slices;
}

/**
 * Index of the unit that starts the next passage. Among the paragraph ends (or,
 * failing that, sentence ends) in the allowed size range, take the one whose
 * following text has the smallest hash. The choice depends on nearby text only,
 * so after an edit the cuts fall back into step. Filling each passage to the brim
 * would instead shift every later cut.
 */
function chooseCut(text, units, first, sha256) {
  const { start } = units[first];
  const sectionEnd = units.at(-1).end;
  if (sectionEnd - start <= MAX_BODY) return units.length;

  let last = first + 1; // a unit always fits, so there is always progress
  while (units[last].end - start <= MAX_BODY) last += 1;

  const cuts = [];
  for (let i = first + 1; i <= last; i++) if (units[i - 1].end - start >= MIN_BODY) cuts.push(i);
  if (cuts.length === 0) return last;

  const roomy = cuts.filter((i) => sectionEnd - units[i].start >= MIN_TAIL);
  const allowed = roomy.length > 0 ? roomy : cuts;
  const atParagraph = allowed.filter((i) => units[i].startsParagraph);
  const options = (atParagraph.length > 0 ? atParagraph : allowed).map((i) => ({
    i,
    key: sha256(text.slice(units[i].start, units[i].end)),
  }));
  return options.reduce((best, option) => (option.key <= best.key ? option : best)).i;
}

/** Where the repeated text before `first` begins: whole sentences if they fit, else from a word. */
function overlapBefore(text, units, first) {
  const { start: bodyStart } = units[first];
  const earliest = bodyStart - PASSAGE_LIMITS.overlap;
  let index = first;
  while (index > 0 && units[index - 1].start >= earliest) index -= 1;
  if (index < first) return { start: units[index].start, mark: "" };

  const word = /\s\S/.exec(text.slice(Math.max(earliest - 1, 0), units[first - 1].end));
  if (!word) return { start: bodyStart, mark: "" }; // an unbroken string has no word to start from
  return { start: Math.max(earliest - 1, 0) + word.index + 1, mark: CUT_MARK };
}

/** @returns {Unit[]} sentences without surrounding whitespace, none longer than MAX_BODY */
function splitUnits(text) {
  const paragraphs = paragraphSpans(text);
  const starts = new Set(paragraphs.map(({ start }) => start));
  // One call for the whole section: starting the segmenter costs far more than
  // a sentence does, so thousands of tiny paragraphs would otherwise take seconds.
  const units = [];
  for (const { index, segment } of sentences.segment(unwrapLines(text, paragraphs))) {
    for (const { start, end } of splitLong(text, index, index + segment.length)) {
      units.push({ start, end, startsParagraph: starts.has(start) });
    }
  }
  return units;
}

/** The same text with line wraps as spaces. The length stays the same, so offsets still match. */
function unwrapLines(text, paragraphs) {
  const parts = paragraphs.map(({ start, end }, i) => {
    const gap = "\n".repeat(start - (paragraphs[i - 1]?.end ?? 0)); // a newline always ends a sentence
    return gap + text.slice(start, end).replace(LINE_WRAP, " ");
  });
  return parts.join("");
}

function paragraphSpans(text) {
  const breaks = [...text.matchAll(/\n[^\S\n]*\n\s*/g)];
  const starts = [0, ...breaks.map((m) => m.index + m[0].length)];
  const ends = [...breaks.map((m) => m.index), text.length];
  return starts.map((start, i) => trimSpan(text, start, ends[i])).filter(({ start, end }) => end > start);
}

function trimSpan(text, start, end) {
  const slice = text.slice(start, end);
  const from = start + (slice.length - slice.trimStart().length);
  return { start: from, end: Math.max(from, start + slice.trimEnd().length) };
}

/** Break a span longer than MAX_BODY at spaces, or anywhere if it has none. */
function splitLong(text, rawStart, rawEnd) {
  const pieces = [];
  let { start, end } = trimSpan(text, rawStart, rawEnd);
  while (end - start > MAX_BODY) {
    const cut = start + lastBreak(text.slice(start, start + MAX_BODY + 1));
    pieces.push(trimSpan(text, start, cut));
    ({ start } = trimSpan(text, cut, end));
  }
  return end > start ? [...pieces, { start, end }] : pieces;
}

/** Offset of the last space in the window, else the last safe place between characters. */
function lastBreak(window) {
  const space = window.search(/\s\S*$/);
  if (space > 0) return space;
  const cut = window.length - 1;
  const splitsPair = /[\uD800-\uDBFF]/.test(window[cut - 1]) && /[\uDC00-\uDFFF]/.test(window[cut]);
  return splitsPair ? cut - 1 : cut;
}
