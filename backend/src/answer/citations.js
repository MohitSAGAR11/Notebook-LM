const CODE = /(```[\s\S]*?```|`[^`\n]+`)/; // list[0] in code is not a citation
const NUMBERS = String.raw`\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*`;
// A marker with the space before it, and a link target when the model added one.
const MARKER = new RegExp(String.raw`([ \t]*)\[(${NUMBERS})\](?:\((?:https?:|\/|#)[^)\n]*\))?`, "g");
const SOURCE_LIST_LINE = /^[ \t]*\[\d{1,3}\]:.*$/gm; // "[1]: Title" would turn [1] into a link
const LENTICULAR = /【(\d{1,3})(?:†[^】\n]*)?】/g; // how some open models write [1]

/** Apply `change` to prose only, leaving code untouched. */
const inProse = (text, change) =>
  text
    .split(CODE)
    .map((part, index) => (index % 2 === 1 ? part : change(part)))
    .join("");

/** "1, 3-4" -> [1, 3, 4] */
function numbersIn(list) {
  return list.split(/[,;]/).flatMap((item) => {
    const [from, to = from] = item.split(/[–-]/).map(Number);
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
  });
}

/** Remove citation markers, e.g. from an earlier answer whose numbers mean something else now. */
export const withoutMarkers = (text) => inProse(text, (prose) => prose.replace(LENTICULAR, "[$1]").replace(MARKER, ""));

/**
 * Keep only the citations that point at a passage we really sent, and number
 * them 1, 2, 3 in the order they appear.
 * @template P
 * @param {string} reply model text with [n] markers, n being the passage's 1-based position
 * @param {P[]} passages in the order they were sent
 * @returns {{ answer: string, cited: P[] }} `cited[0]` belongs to [1] in `answer`
 */
export function resolveCitations(reply, passages) {
  const order = []; // passage numbers as sent, in order of first appearance
  const renumber = (_match, space, list) => {
    const valid = [...new Set(numbersIn(list))].filter((n) => n >= 1 && n <= passages.length);
    for (const n of valid) if (!order.includes(n)) order.push(n);
    return valid.length === 0 ? "" : space + valid.map((n) => `[${order.indexOf(n) + 1}]`).join("");
  };
  const answer = inProse(reply, (prose) =>
    prose.replace(LENTICULAR, "[$1]").replace(SOURCE_LIST_LINE, "").replace(MARKER, renumber),
  ).trim();
  return { answer, cited: order.map((n) => passages[n - 1]) };
}

/** The contract's citation shape. */
export const toCitation = (passage, index) => ({
  n: index + 1,
  chunkId: passage.chunkId,
  documentId: passage.documentId,
  title: passage.title,
  url: passage.url ?? null,
  connector: passage.connector,
  kind: passage.kind,
  heading: passage.heading ?? null,
  page: passage.page ?? null,
  text: passage.text,
  updatedAt: passage.updatedAt ?? null,
  score: passage.rerankScore ?? passage.rrfScore ?? null,
});
