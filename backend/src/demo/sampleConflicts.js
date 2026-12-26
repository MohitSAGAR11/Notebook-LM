import { readFileSync } from "node:fs";
import { z } from "zod";
import { pairHash } from "../conflicts/pairs.js";
import { candidateSummary } from "../conflicts/store.js";

/**
 * Example rows for the conflicts page: planted contradictions that the committed
 * scan of the demo company really found. The ones it missed are never added, or
 * the demo would show more than the scan can do.
 */
const SCAN_RESULT = new URL("../../eval/results/conflicts.json", import.meta.url);

const ScanResultSchema = z.object({
  perQuestion: z.array(z.object({ id: z.string().optional(), isFound: z.boolean().optional() })),
});

/** @returns {string[]} manifest ids of the contradictions that the committed scan found */
export function readFoundConflicts(url = SCAN_RESULT) {
  try {
    const { perQuestion } = ScanResultSchema.parse(JSON.parse(readFileSync(url, "utf8")));
    return perQuestion.filter(({ isFound }) => isFound).map(({ id }) => id);
  } catch (err) {
    console.warn(`[demo] no sample conflicts, the scan result can't be read: ${err.message}`);
    return [];
  }
}

/**
 * Runs at every start. It adds what is missing and removes unjudged samples that
 * are no longer wanted. Confirmed rows and people's decisions stay as they are.
 * @param {import("../db/client.js").Db} db
 * @param {{ sourceId: string, conflicts: { id: string, topic: string, a: Side, b: Side }[] }} input
 * @typedef {{ doc: string, quote: string }} Side
 */
export async function saveSampleConflicts(db, { sourceId, conflicts }) {
  const samples = await findPassages(db, { sourceId, conflicts });
  await db.tx(async (tx) => {
    await removeOthers(tx, sourceId, samples);
    await addSamples(tx, samples);
  });
}

async function findPassages(db, { sourceId, conflicts }) {
  const documents = [...new Set(conflicts.flatMap(({ a, b }) => [a.doc, b.doc]))];
  const { rows } = await db.query(
    `select c.id, c.chunk_hash as hash, c.text, d.external_id as doc, d.title
     from chunks c join documents d on d.id = c.document_id
     where d.source_id = $1 and d.external_id = any($2::text[]) order by c.chunk_index`,
    [sourceId, documents],
  );
  const isStored = ({ doc }) => rows.some((row) => row.doc === doc);
  const sideOf = ({ doc, quote }) => {
    const passage = rows.find((row) => row.doc === doc && row.text.includes(quote));
    return passage && { ...passage, claim: quote };
  };
  return conflicts
    .filter(({ a, b }) => isStored(a) && isStored(b))
    .flatMap(({ id, topic, a, b }) => {
      const sides = [sideOf(a), sideOf(b)];
      if (sides.every(Boolean)) return [{ topic, sides: inScanOrder(sides) }];
      console.warn(`[demo] sample conflict ${id} left out: a quote is not in its document`);
      return [];
    });
}

/** The scan puts the smaller hash first. The same order here makes it the same row. */
const inScanOrder = ([a, b]) => (a.hash < b.hash ? [a, b] : [b, a]);

const chunkIds = (samples, side) => samples.map(({ sides }) => sides[side].id);

const removeOthers = (tx, sourceId, samples) =>
  tx.query(
    `delete from conflicts c using documents d
     where d.id = c.document_a and d.source_id = $1 and c.is_sample and c.stage = 'candidate' and c.status = 'open'
       and not exists (select 1 from unnest($2::uuid[], $3::uuid[]) as w (a, b) where w.a = c.chunk_a and w.b = c.chunk_b)`,
    [sourceId, chunkIds(samples, 0), chunkIds(samples, 1)],
  );

/** Leaves out pairs that a scan has cleared since, so a restart doesn't bring them back. */
const addSamples = (tx, samples) =>
  tx.query(
    `insert into conflicts (chunk_a, chunk_b, document_a, document_b, topic, summary, claim_a, claim_b, stage, is_sample)
     select a.id, b.id, a.document_id, b.document_id, w.topic, w.summary, w.claim_a, w.claim_b, 'candidate', true
     from unnest($1::uuid[], $2::uuid[], $3::text[], $4::text[], $5::text[], $6::text[])
       as w (a, b, topic, summary, claim_a, claim_b)
     join chunks a on a.id = w.a
     join chunks b on b.id = w.b
     where not exists (select 1 from conflict_checks k where k.pair_hash = ${pairHash("a", "b")} and k.verdict <> 'conflict')
     on conflict (chunk_a, chunk_b) do update set is_sample = true where not conflicts.is_sample`,
    [
      chunkIds(samples, 0),
      chunkIds(samples, 1),
      samples.map(({ topic }) => topic),
      samples.map(({ sides }) => candidateSummary(sides[0].title, sides[1].title)),
      samples.map(({ sides }) => sides[0].claim),
      samples.map(({ sides }) => sides[1].claim),
    ],
  );
