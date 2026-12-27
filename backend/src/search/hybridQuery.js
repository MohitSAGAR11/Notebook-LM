import { visibleTo } from "../auth/principals.js";
import { toVector } from "../db/client.js";

/**
 * How quickly a passage's place in a list stops mattering (reciprocal rank
 * fusion). 60 is the value from the original paper: first place is worth little
 * more than second, so a passage found by both searches beats one found by one.
 */
const RRF_K = 60;
// People rarely use the document's own words, so shared words are the weaker signal of the two.
const TEXT_WEIGHT = 0.5;
const PER_LIST = 40; // hits taken from each search before merging
const PER_DOCUMENT = 12; // of those, how many may come from one document, so a long one can't fill the list

/*
 * One statement, so permissions and passages come from the same snapshot.
 * $1 principals, $2 question vector, $3 question text, $4 hits per list, $5 of them per document.
 *
 * - `visible` is the permission filter. Everything after it can only narrow it.
 *   Word counts use it too, so hidden documents can't influence a score.
 * - Vector search is exact: an approximate index could drop results after filtering.
 * - Text search takes any passage sharing a word with the question. Requiring all
 *   of them, as Postgres does by default, almost never matches a natural question.
 *   Rare words count for more than common ones, which ts_rank doesn't do.
 * - Each word is quoted again as a tsquery, so no character in it is an operator.
 *   A question of stop words only has no words, and so no text hits.
 * - The title counts as part of each passage, since passages rarely repeat it.
 * - Many passages share the same words and so the same text score, which is rounded
 *   because the order of adding changes its last digits. The one closest in
 *   meaning goes first, then the one earliest in its document. Ids are random, so
 *   ordering by them would give another answer each time the documents are loaded.
 */
const HYBRID_SQL = String.raw`
  with visible as materialized (
    select d.id, d.title, d.url, d.kind, s.connector,
           coalesce(d.source_updated_at, d.updated_at) as updated_at,
           to_tsvector('english', d.title) as title_tsv
    from documents d join sources s on s.id = d.source_id
    where ${visibleTo("d", "$1")}
  ),
  nearest as (
    select c.id, c.document_id, c.chunk_index, 1 - (c.embedding <=> $2::vector) as score,
           row_number() over (partition by c.document_id order by c.embedding <=> $2::vector, c.chunk_index) as nth
    from chunks c join visible v on v.id = c.document_id
  ),
  by_vector as (
    select id, score, row_number() over (order by score desc, chunk_index, id) as rank
    from nearest where nth <= $5
    order by score desc, chunk_index, id
    limit $4
  ),
  words as (
    select lexeme, ('''' || replace(replace(lexeme, '\', '\\'), '''', '''''') || '''')::tsquery as word
    from unnest(to_tsvector('english', $3))
  ),
  matches as (
    select w.lexeme, c.id from words w join chunks c on c.tsv @@ w.word join visible v on v.id = c.document_id
    union
    select w.lexeme, c.id from words w join visible v on v.title_tsv @@ w.word join chunks c on c.document_id = v.id
  ),
  weights as (
    select lexeme, ln(1 + (select count(*) from nearest)::float8 / count(*)) as weight from matches group by lexeme
  ),
  matching as (
    select m.id, round(sum(w.weight)::numeric, 9) as score, n.score as closeness, n.chunk_index, n.document_id
    from matches m join weights w using (lexeme) join nearest n on n.id = m.id
    group by m.id, n.score, n.chunk_index, n.document_id
  ),
  best_matching as (
    select *, row_number() over (partition by document_id order by score desc, closeness desc, chunk_index) as nth
    from matching
  ),
  by_text as (
    select id, row_number() over (order by score desc, closeness desc, chunk_index, id) as rank
    from best_matching where nth <= $5
    order by score desc, closeness desc, chunk_index, id
    limit $4
  ),
  fused as (
    select id, bv.rank as vector_rank, bv.score as vector_score, bt.rank as text_rank,
           coalesce(1.0 / (${RRF_K} + bv.rank), 0) + coalesce(${TEXT_WEIGHT} / (${RRF_K} + bt.rank), 0) as rrf_score
    from by_vector bv full join by_text bt using (id)
  )
  select c.id as "chunkId", c.document_id as "documentId", v.title, v.url, v.connector, v.kind,
         c.heading, c.page, c.chunk_index as "chunkIndex", c.text, v.updated_at as "updatedAt",
         f.vector_rank::int as "vectorRank", f.vector_score::float8 as "vectorScore",
         f.text_rank::int as "textRank", f.rrf_score::float8 as "rrfScore", null as "rerankScore"
  from fused f
  join chunks c on c.id = f.id
  join visible v on v.id = c.document_id
  order by f.rrf_score desc, f.vector_rank nulls last, f.text_rank`;

/**
 * Passages the principals may read, best first by fused rank.
 * Only searchChunks() may call this: it is what guarantees the principals are checked.
 * @param {import("../db/client.js").Queryable} db
 */
export async function hybridQuery(db, { principals, question, vector }) {
  const { rows } = await db.query(HYBRID_SQL, [principals, toVector(vector), question, PER_LIST, PER_DOCUMENT]);
  return rows;
}
