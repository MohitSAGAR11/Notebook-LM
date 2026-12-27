/**
 * Take the first `limit` passages, but never fill every slot from one document
 * while another has something to offer: a question that spans two documents
 * can't be answered from one, and a long document that repeats itself would
 * otherwise take them all. Order within the result is unchanged.
 * @template {{ documentId: string }} T
 * @param {T[]} ranked best first
 * @param {number} limit
 * @returns {T[]}
 */
export function shareSlots(ranked, limit) {
  const top = ranked.slice(0, limit);
  const [first] = top;
  const isOneDocument = top.length > 1 && top.every((passage) => passage.documentId === first.documentId);
  const other = isOneDocument && ranked.find((passage) => passage.documentId !== first.documentId);
  return other ? [...top.slice(0, -1), other] : top;
}
