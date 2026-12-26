// Sources are the passages answers cite. Each distinct passage gets one number
// per notebook, in the order it was first cited, so "1" means the same passage
// everywhere in a conversation, whatever marker a later answer used for it.

const MARKER = /\[(\d{1,3})\]/g;

const CONNECTORS = {
  drive: "Google Drive",
  slack: "Slack",
  upload: "Upload",
  demo: "Demo files",
};

/**
 * Merge an answer's citations into the register without changing it.
 * @param {ReadonlyArray<object>} register sources so far
 * @param {ReadonlyArray<{ n: number, chunkId: string }>} citations
 * @returns {{ register: object[], numbers: Record<number, number> }} the new
 *   register, and which source number each `[n]` in this answer stands for
 */
export function fileCitations(register, citations) {
  return citations.reduce(
    ({ register: filed, numbers }, { n, ...passage }) => {
      const known = filed.find((s) => s.chunkId === passage.chunkId);
      const source = known ?? { ...passage, number: filed.length + 1 };
      return {
        register: known ? filed : [...filed, source],
        numbers: { ...numbers, [n]: source.number },
      };
    },
    { register: [...register], numbers: {} },
  );
}

/**
 * Cut text at its `[n]` markers. A marker that matches no citation stays text,
 * so the reader sees what the model wrote instead of a button that does nothing.
 * @returns {Array<string | { marker: number, number: number }>}
 */
export function splitMarkers(text, numbers) {
  const parts = [];
  let from = 0;
  for (const match of text.matchAll(MARKER)) {
    const marker = Number(match[1]);
    if (!Object.hasOwn(numbers, marker)) continue;
    if (match.index > from) parts.push(text.slice(from, match.index));
    parts.push({ marker, number: numbers[marker] });
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

/** Where a passage sits: "Parental leave, page 11", "Page 2", "Thread". */
export function placeLabel({ heading, page, kind }) {
  if (heading && page) return `${heading}, page ${page}`;
  if (heading) return heading;
  if (page) return `Page ${page}`;
  return kind === "thread" ? "Thread" : "Passage";
}

export const connectorLabel = (connector) => CONNECTORS[connector] ?? "Other";
