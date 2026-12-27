import { isGuestColumn } from "../auth/principals.js";

/**
 * Finds passages of different documents that talk about the same thing. SQL
 * only: this is a background job over every document, so its rows must never go
 * straight to a person (see conflicts/read.js for that).
 */
// Closest passages from other documents, per passage. Counted separately for
// uploads: anyone may upload, and copies of a passage would fill all its places.
const NEIGHBOURS = 5;
const MIN_SIMILARITY = 0.5;
const MAX_PAIRS = 600; // bounds one night's work; the rest wait for the next night

/** Raise when the local model or its limits change, so old "unrelated" verdicts are checked again. */
export const SCAN_VERSION = "s1";

/**
 * Pairs that nobody has judged yet, closest first, and those with an uploaded
 * file after all others. Guests' files are left out: they last a day, and
 * nothing from them may stay behind in a verdict. `a` is always the passage
 * with the smaller content hash, so a pair has one identity in either order.
 * Decided or confirmed conflicts are skipped; open candidates come back, so an
 * LLM can still judge them.
 */
export async function findUnjudgedPairs(db) {
  const { rows } = await db.query(
    `with passages as materialized (
       select c.id, c.document_id, c.chunk_hash, c.embedding, s.connector = 'upload' as is_upload
       from chunks c join documents d on d.id = c.document_id join sources s on s.id = d.source_id
       where not (${isGuestColumn("d.owner_email")})
     ),
     near as (
       select a.id as left_id, a.chunk_hash as left_hash, b.id as right_id, b.chunk_hash as right_hash,
              1 - b.distance as similarity, a.is_upload or origin.is_upload as involves_upload
       from passages a
       cross join (values (false), (true)) as origin (is_upload)
       cross join lateral (
         select c.id, c.chunk_hash, c.embedding <=> a.embedding as distance
         from passages c
         where c.is_upload = origin.is_upload and c.document_id <> a.document_id and c.chunk_hash <> a.chunk_hash
         order by c.embedding <=> a.embedding, c.id
         limit $1
       ) b
       where 1 - b.distance >= $2
     ),
     pairs as (
       select case when left_hash < right_hash collate "C" then left_id else right_id end as a_id,
              case when left_hash < right_hash collate "C" then right_id else left_id end as b_id,
              max(similarity) as similarity, bool_or(involves_upload) as involves_upload
       from near
       group by 1, 2
     )
     select ${PASSAGE_COLUMNS("a", "da")}, ${PASSAGE_COLUMNS("b", "db")},
            ${pairHash("a", "b")} as pair_hash, p.similarity, p.involves_upload,
            exists (select 1 from sources s where s.id in (da.source_id, db.source_id) and s.connector <> 'demo') as is_private
     from pairs p
     join chunks a on a.id = p.a_id join documents da on da.id = a.document_id
     join chunks b on b.id = p.b_id join documents db on db.id = b.document_id
     where not exists (select 1 from conflict_checks k where k.pair_hash = ${pairHash("a", "b")})
       and not exists (select 1 from conflicts c where c.chunk_a = a.id and c.chunk_b = b.id
                       and (c.status <> 'open' or c.stage = 'confirmed'))
     order by p.involves_upload, p.similarity desc, pair_hash, a.id, b.id
     limit $3`,
    [NEIGHBOURS, MIN_SIMILARITY, MAX_PAIRS],
  );
  return rows.map((row) => ({
    pairHash: row.pair_hash,
    similarity: row.similarity,
    involvesUpload: row.involves_upload,
    isPrivate: row.is_private, // false only when both documents are the demo's invented ones
    a: toPassage(row, "a"),
    b: toPassage(row, "b"),
  }));
}

/** SQL for the content identity of a pair whose `a` has the smaller hash. */
export const pairHash = (a, b) => `'${SCAN_VERSION}:' || ${a}.chunk_hash || ':' || ${b}.chunk_hash`;

const PASSAGE_COLUMNS = (chunk, doc) =>
  `${chunk}.id as ${chunk}_chunk_id, ${chunk}.chunk_hash as ${chunk}_chunk_hash, ${chunk}.document_id as ${chunk}_document_id, ${chunk}.text as ${chunk}_text,
   ${chunk}.heading as ${chunk}_heading, ${doc}.title as ${chunk}_title, ${doc}.source_updated_at as ${chunk}_updated_at`;

const toPassage = (row, side) => ({
  chunkId: row[`${side}_chunk_id`],
  chunkHash: row[`${side}_chunk_hash`],
  documentId: row[`${side}_document_id`],
  text: row[`${side}_text`],
  heading: row[`${side}_heading`],
  title: row[`${side}_title`],
  updatedAt: row[`${side}_updated_at`],
});
