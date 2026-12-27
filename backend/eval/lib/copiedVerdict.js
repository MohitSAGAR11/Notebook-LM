import { SCAN_VERSION } from "../../src/conflicts/pairs.js";
import { saveVerdict } from "../../src/conflicts/store.js";
import { ingestDocument, removeDocument } from "../../src/ingest/ingestDocument.js";
import { buildIndex, visibleDocs } from "./leak.js";
import { containsQuote } from "./metrics.js";

/**
 * Verdicts are remembered by content, so one about two hidden documents also
 * applies to copies of them. Someone who can open only the copies must not get
 * the model's words about the originals, which name them.
 *
 * @param {{ corpus: object, check: (name: string, persona: object, context: object) => Promise<object> }} input
 * @returns {Promise<{ ask: object, conflict: string, copies: string[] } | null>} null when nobody has a hidden contradiction
 */
export async function checkCopiedVerdict(ctx, { corpus, check }) {
  const target = findHidden(corpus);
  if (!target) return null;
  const { persona, conflict } = target;
  const originals = [conflict.a, conflict.b].map(({ doc }) => corpus.documents.find((d) => d.id === doc));
  const { rows } = await ctx.db.query("select source_id from documents where external_id = $1", [originals[0].id]);
  const sourceId = rows[0].source_id;
  const copies = originals.map((doc, i) => ({ id: `copy-${doc.id}`, title: `Copied file ${i + 1}`, doc }));
  try {
    for (const copy of copies) await ingestDocument(ctx, toInput(copy, { sourceId, persona }));
    await rememberVerdict(ctx.db, { conflict, originals });
    const visible = new Set([...visibleDocs(corpus, persona), ...copies.map(({ id }) => id)]);
    const ask = await check("copied verdict", persona, { index: await buildIndex(ctx.db), visible });
    return { ask, conflict: conflict.id, copies: copies.map(({ id }) => id) };
  } finally {
    for (const { id } of copies) await removeDocument(ctx, { sourceId, externalId: id });
    await ctx.db.query("delete from conflict_checks where detail->>'by' = $1", [MARK]);
  }
}

const MARK = "leak-test";

/** The contradiction and persona with the most hidden documents: both, or else one. */
function findHidden(corpus) {
  const options = corpus.personas.flatMap((persona) => {
    const visible = visibleDocs(corpus, persona);
    return corpus.conflicts.map((conflict) => ({
      persona,
      conflict,
      hidden: [conflict.a, conflict.b].filter(({ doc }) => !visible.has(doc)).length,
    }));
  });
  return options.filter(({ hidden }) => hidden > 0).sort((x, y) => y.hidden - x.hidden)[0] ?? null;
}

const toInput = ({ id, title, doc }, { sourceId, persona }) => ({
  sourceId,
  externalId: id,
  kind: doc.kind,
  title,
  url: null,
  mimeType: null,
  ownerEmail: null,
  sections: doc.sections,
  contentHash: id,
  sourceUpdatedAt: doc.updatedAt,
  metadata: {},
  access: { principals: [`user:${persona.email}`], status: "ok", note: null },
});

/** What the scan stores when the model confirms the pair, in words that name both originals. */
async function rememberVerdict(db, { conflict, originals }) {
  const { rows } = await db.query(
    `select c.chunk_hash as hash, c.text, c.document_id, d.external_id as doc
     from chunks c join documents d on d.id = c.document_id where d.external_id = any($1::text[])`,
    [originals.map((doc) => doc.id)],
  );
  const sides = [conflict.a, conflict.b].map(({ doc, quote }) => ({
    ...rows.find((row) => row.doc === doc && containsQuote(row.text, quote)),
    quote,
  }));
  const [a, b] = sides[0].hash < sides[1].hash ? sides : [sides[1], sides[0]];
  const names = originals.map((doc) => `“${doc.title}”`).join(" and ");
  await saveVerdict(db, { pairHash: `${SCAN_VERSION}:${a.hash}:${b.hash}` }, "conflict", {
    ...{ by: MARK, hashA: a.hash, hashB: b.hash, documentA: a.document_id, documentB: b.document_id },
    ...{ topic: names, summary: `${names} disagree.`, claimA: a.quote, claimB: b.quote, confidence: 1 },
  });
}
