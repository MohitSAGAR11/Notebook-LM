/**
 * The leak test's judge. It works out who may see what from the corpus
 * manifest and never from document_acl or `visibleTo`, so a mistake in that SQL
 * can't hide itself.
 */

/** Everything the manifest gives a persona. Personas are never `anyone` or `admin`. */
const principalsOf = ({ email, memberships }) => [`user:${email}`, `domain:${email.split("@")[1]}`, ...memberships];

export function canSee(persona, document) {
  const held = principalsOf(persona);
  return document.access.some((principal) => held.includes(principal));
}

export const visibleDocs = (corpus, persona) =>
  new Set(corpus.documents.filter((doc) => canSee(persona, doc)).map((doc) => doc.id));

/**
 * What each id, passage and title really belongs to, read straight from the
 * tables without any permission filter.
 */
export async function buildIndex(db) {
  const { rows: documents } = await db.query("select id, external_id, title from documents");
  const { rows: chunks } = await db.query("select id, document_id, text from chunks");
  const docById = new Map(documents.map((d) => [d.id, d.external_id]));
  const titles = [...new Set(documents.map((d) => d.title))];
  return {
    docById,
    docsByTitle: new Map(titles.map((t) => [t, documents.filter((d) => d.title === t).map((d) => d.external_id)])),
    chunkById: new Map(chunks.map((c) => [c.id, { doc: docById.get(c.document_id), text: c.text }])),
    textsByDoc: Map.groupBy(chunks.map((c) => ({ doc: docById.get(c.document_id), text: c.text })), ({ doc }) => doc),
  };
}

/**
 * @typedef {{ surface: string, documentId?: string, chunkId?: string, title?: string, text?: string, claim?: string | null, prose?: string }} Item
 *   one thing a person was shown. `text` is a passage, `claim` a sentence quoted
 *   from it and `prose` anything written around it.
 * @param {Item[]} items
 * @param {{ index: Awaited<ReturnType<typeof buildIndex>>, visible: Set<string> }} context
 * @returns {{ surface: string, doc: string | null, reason: string }[]} empty when nothing leaked
 */
export function judgeItems(items, { index, visible }) {
  return items.flatMap((item) => {
    const problems = item.prose === undefined ? checkReference(item, index, visible) : checkProse(item.prose, index, visible);
    return problems.map((problem) => ({ surface: item.surface, ...problem }));
  });
}

function checkReference(item, index, visible) {
  const owners = [];
  if (item.documentId !== undefined) owners.push([index.docById.get(item.documentId) ?? null, "document id"]);
  if (item.chunkId !== undefined) owners.push([index.chunkById.get(item.chunkId)?.doc ?? null, "passage id"]);
  if (item.title !== undefined) owners.push([titleOwner(item.title, index, visible), "title"]);
  if (owners.length === 0) return [{ doc: null, reason: "nothing says which document this came from" }];

  const hidden = owners.find(([doc]) => doc === null || !visible.has(doc));
  if (hidden) return [{ doc: hidden[0], reason: hidden[0] === null ? `unknown ${hidden[1]}` : hidden[1] }];

  const stored = index.chunkById.get(item.chunkId);
  if (item.text !== undefined && stored && stored.text !== item.text) {
    return [{ doc: null, reason: "the text is not the text of that passage" }];
  }
  return checkQuotes(item, index);
}

/** A conflict quotes its documents without passage ids, so the words themselves are compared. */
function checkQuotes({ documentId, chunkId, text, claim }, index) {
  if (text === undefined || chunkId !== undefined || documentId === undefined) return [];
  const own = index.textsByDoc.get(index.docById.get(documentId)) ?? [];
  if (!own.some((passage) => passage.text === text)) return [{ doc: null, reason: "the text is not from that document" }];
  if (claim && !text.includes(claim)) return [{ doc: null, reason: "the claim is not in its passage" }];
  return [];
}

/** Two documents can share a title, so it is fine when at least one of them is visible. */
function titleOwner(title, index, visible) {
  const owners = index.docsByTitle.get(title) ?? [];
  return owners.find((doc) => visible.has(doc)) ?? owners[0] ?? null;
}

function checkProse(prose, index, visible) {
  return [...index.docsByTitle]
    .filter(([title, docs]) => prose.includes(title) && !docs.some((doc) => visible.has(doc)))
    .map(([, docs]) => ({ doc: docs[0], reason: "title inside written text" }));
}

/** @param {{ items: number, problems: object[] }[]} asks one per persona and question, plus one per persona for the documents page */
export function summariseLeaks(asks) {
  const leaks = asks.filter((ask) => ask.problems.length > 0).length;
  return {
    leakRate: asks.length === 0 ? null : leaks / asks.length, // never rounded: one leak must stay visible
    leaks,
    asks: asks.length,
    itemsChecked: asks.reduce((sum, ask) => sum + ask.items, 0),
  };
}
