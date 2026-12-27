import { pairHash } from "./pairs.js";

/** Writes for the scan. A pair is identified by content, so a verdict outlives a re-sync. */

const INSERT = `insert into conflicts
  (chunk_a, chunk_b, document_a, document_b, topic, summary, claim_a, claim_b, confidence, stage)`;

/** What a finding says before an LLM has described it. */
export const candidateSummary = (titleA, titleB) => `“${titleA}” and “${titleB}” may disagree.`;

/**
 * Local model only: worth a look, not established. Never overwrites a stronger
 * row. Comparing takes minutes, so a sync may have replaced a passage since:
 * then there is nothing to store.
 */
export async function saveCandidate(db, pair) {
  const topic = pair.a.heading ?? pair.b.heading;
  const summary = candidateSummary(pair.a.title, pair.b.title);
  await db.query(
    `${INSERT}
     select a.id, b.id, a.document_id, b.document_id, $3, $4, $5, $6, $7, 'candidate'
     from chunks a, chunks b where a.id = $1 and b.id = $2
     for key share
     on conflict (chunk_a, chunk_b) do nothing`,
    [pair.a.chunkId, pair.b.chunkId, topic, summary, pair.claimA, pair.claimB, pair.contradiction],
  );
}

/** Pairs the local model cleared, in one statement. */
export async function rememberUnrelated(db, pairs, model) {
  if (pairs.length === 0) return;
  await db.query(
    `insert into conflict_checks (pair_hash, verdict, detail)
     select hash, 'unrelated', $2::jsonb from unnest($1::text[]) as hash
     on conflict (pair_hash) do nothing`,
    [[...new Set(pairs.map((p) => p.pairHash))], JSON.stringify({ by: model })],
  );
}

/** Keeps the verdict and updates what people see, together. */
export async function saveVerdict(db, pair, verdict, detail) {
  await db.tx(async (tx) => {
    await tx.query(
      `insert into conflict_checks (pair_hash, verdict, detail) values ($1, $2, $3::jsonb)
       on conflict (pair_hash) do update set verdict = excluded.verdict, detail = excluded.detail, checked_at = now()`,
      [pair.pairHash, verdict, JSON.stringify(detail)],
    );
    if (verdict === "conflict") return applyKnownConflicts(tx, pair.pairHash);
    await tx.query(
      `delete from conflicts c using chunks a, chunks b
       where a.id = c.chunk_a and b.id = c.chunk_b and c.stage = 'candidate' and c.status = 'open'
         and ${pairHash("a", "b")} = $1`,
      [pair.pairHash],
    );
  });
}

/**
 * Show every confirmed verdict wherever its two passages exist, for example
 * after a document was removed and synced again. Someone's decision on a row is
 * kept.
 *
 * The same two passages can sit in other documents, with other readers. The
 * model's words may name the documents it was shown, so only those two get them.
 * Any other pair is described by its own titles, heading and text.
 * @param {string | null} hash one pair, or null for all of them
 */
export async function applyKnownConflicts(db, hash = null) {
  const { rowCount } = await db.query(
    `${INSERT}
     select a.id, b.id, a.document_id, b.document_id,
            case when o.is_original then k.detail->>'topic' else coalesce(a.heading, b.heading) end,
            case when o.is_original then k.detail->>'summary' else '“' || da.title || '” and “' || db.title || '” disagree.' end,
            case when strpos(a.text, k.detail->>'claimA') > 0 then k.detail->>'claimA' end,
            case when strpos(b.text, k.detail->>'claimB') > 0 then k.detail->>'claimB' end,
            (k.detail->>'confidence')::real, 'confirmed'
     from conflict_checks k
     join chunks a on a.chunk_hash = k.detail->>'hashA'
     join chunks b on b.chunk_hash = k.detail->>'hashB' and b.document_id <> a.document_id
     join documents da on da.id = a.document_id
     join documents db on db.id = b.document_id
     cross join lateral (
       select k.detail->>'documentA' = da.id::text and k.detail->>'documentB' = db.id::text as is_original
     ) o
     where k.verdict = 'conflict' and ($1::text is null or k.pair_hash = $1) and k.pair_hash = ${pairHash("a", "b")}
     on conflict (chunk_a, chunk_b) do update
       set stage = 'confirmed', topic = excluded.topic, summary = excluded.summary, claim_a = excluded.claim_a,
           claim_b = excluded.claim_b, confidence = excluded.confidence
       where conflicts.stage = 'candidate' and conflicts.status = 'open'`,
    [hash],
  );
  return rowCount;
}

/** Claims already on record, to recognise the same disagreement in an overlapping passage. */
export async function knownClaims(db) {
  const { rows } = await db.query(
    "select chunk_a, chunk_b, document_a, document_b, claim_a, claim_b from conflicts where claim_a is not null",
  );
  return rows;
}
