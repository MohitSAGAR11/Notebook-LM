import { scanConflicts } from "../../src/conflicts/scan.js";
import { containsQuote, round } from "./metrics.js";

export const CONFLICTS_LABEL =
  "Contradiction scan, local stage only: similar passages found in SQL, then a small contradiction model (nli-deberta-v3-xsmall). No LLM confirmed or refuted anything, so every finding is a candidate. Precision counts only the contradictions planted in the invented demo company as real. The rule was changed once after a first run on this same company, which found 5 of 11 at 21% precision. Its limits were chosen on separate sentence pairs, but leaving out date stamps and speaker names was prompted by that run's false alarms, so these are not results on unseen documents.";

const holds = (side, expected) => side.doc === expected.doc && containsQuote(side.text, expected.quote);
const isSame = (finding, { a, b }) =>
  (holds(finding.a, a) && holds(finding.b, b)) || (holds(finding.a, b) && holds(finding.b, a));

/**
 * A finding is right when its two passages hold the two quotes of a planted
 * contradiction. The same documents with other passages don't count.
 * @param {{ planted: object[], nearMisses: object[], found: { a: { doc: string, text: string }, b: { doc: string, text: string } }[] }} input
 */
export function scoreConflicts({ planted, nearMisses, found }) {
  const isFound = (pair) => found.some((finding) => isSame(finding, pair));
  const right = found.filter((finding) => planted.some((pair) => isSame(finding, pair)));
  const missed = planted.filter((pair) => !isFound(pair)).map((pair) => pair.id);
  return {
    metrics: {
      recall: planted.length === 0 ? null : round((planted.length - missed.length) / planted.length),
      precision: found.length === 0 ? null : round(right.length / found.length),
      planted: planted.length,
      plantedFound: planted.length - missed.length,
      reported: found.length,
      nearMisses: nearMisses.length,
      nearMissesReported: nearMisses.filter(isFound).length,
    },
    missed,
    falseAlarms: found.filter((finding) => !right.includes(finding)),
  };
}

/** Run the scan without an LLM and compare what it stored with the manifest. */
export async function evaluateConflictScan(ctx, { corpus, nli }) {
  const { errors: _none, ...scan } = await scanConflicts(ctx, { nli });
  const { rows } = await ctx.db.query(
    `select c.confidence, c.claim_a, c.claim_b, da.external_id as doc_a, db.external_id as doc_b, ca.text as text_a, cb.text as text_b
     from conflicts c join documents da on da.id = c.document_a join documents db on db.id = c.document_b
     join chunks ca on ca.id = c.chunk_a join chunks cb on cb.id = c.chunk_b
     order by c.confidence desc, da.external_id, db.external_id`,
  );
  const found = rows.map((row) => ({
    a: { doc: row.doc_a, text: row.text_a, claim: row.claim_a },
    b: { doc: row.doc_b, text: row.text_b, claim: row.claim_b },
    contradiction: round(row.confidence),
  }));
  const { metrics, missed, falseAlarms } = scoreConflicts({
    planted: corpus.conflicts,
    nearMisses: corpus.nearMisses ?? [],
    found,
  });
  const brief = ({ a, b, contradiction }) => ({ contradiction, a: `${a.doc}: ${a.claim}`, b: `${b.doc}: ${b.claim}` });
  return {
    metrics: { ...metrics, pairsCompared: scan.pairs, stage: "candidate" },
    perQuestion: [
      ...corpus.conflicts.map(({ id }) => ({ id, isFound: !missed.includes(id) })),
      ...falseAlarms.map((finding) => ({ falseAlarm: brief(finding) })),
    ],
  };
}
