// What the library says about a document, worked out from the API shape.

/** Documents whose title, source or audience matches every word typed. */
export function filterDocuments(documents, { text, source }) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return documents.filter((d) => {
    if (source && d.sourceName !== source) return false;
    const haystack = [d.title, d.sourceName, ...d.access.map((a) => a.label)].join(" ").toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

export const sourceNames = (documents) =>
  [...new Set(documents.map((d) => d.sourceName).filter(Boolean))].toSorted((a, b) => a.localeCompare(b));

export const byNewest = (documents) =>
  documents.toSorted((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));

/** `isMine` also covers Drive files a person owns; only uploads can be deleted here. */
export const canDelete = (document) => document.connector === "upload" && document.isMine === true;

export const isAdminsOnly = (document) => document.aclStatus === "unreadable";
