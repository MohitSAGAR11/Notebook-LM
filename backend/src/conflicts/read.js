import { z } from "zod";
import { assertPrincipals, visibleTo } from "../auth/principals.js";
import { notFound } from "../lib/errors.js";

const MAX_CONFLICTS = 200;

/**
 * Who may see a conflict, as SQL for documents a and b and the reader's
 * principals in $1. It quotes both documents, so the reader must be able to open
 * both. Most findings of the local model alone are wrong, so those go to admins;
 * demo visitors get the samples, which are about invented documents.
 */
const MAY_SEE = `${visibleTo("a", "$1")} and ${visibleTo("b", "$1")} and (
  c.stage = 'confirmed'
  or 'admin' = any($1::text[])
  or (c.is_sample and exists (
    select 1 from users u where u.persona_key is not null and 'user:' || u.email = any($1::text[]))))`;

const VISIBLE_CONFLICTS = `
  select c.id, c.topic, c.summary, c.stage, c.status, c.is_sample, c.detected_at, c.claim_a, c.claim_b,
         a.id as a_id, a.title as a_title, a.url as a_url, a.source_updated_at as a_updated_at, ca.text as a_text,
         b.id as b_id, b.title as b_title, b.url as b_url, b.source_updated_at as b_updated_at, cb.text as b_text
  from conflicts c
  join documents a on a.id = c.document_a
  join documents b on b.id = c.document_b
  join chunks ca on ca.id = c.chunk_a
  join chunks cb on cb.id = c.chunk_b
  where ${MAY_SEE}`;

const ORDER = `order by (c.status = 'open') desc, (c.stage = 'confirmed') desc, c.detected_at desc, c.id limit ${MAX_CONFLICTS}`;

/** @param {{ principals: string[] }} reader @returns {Promise<Conflict[]>} open and confirmed ones first */
export async function listConflicts({ db }, { principals }) {
  const { rows } = await db.query(`${VISIBLE_CONFLICTS} ${ORDER}`, [assertPrincipals(principals)]);
  return rows.map(toConflict);
}

/** Open conflicts that involve any of these documents, for the notice under an answer. */
export async function conflictsForDocuments({ db }, { principals, documentIds }) {
  assertPrincipals(principals);
  if (documentIds.length === 0) return [];
  const { rows } = await db.query(
    `${VISIBLE_CONFLICTS} and c.status = 'open'
       and (c.document_a = any($2::uuid[]) or c.document_b = any($2::uuid[])) ${ORDER}`,
    [principals, documentIds],
  );
  return rows.map(toConflict);
}

/**
 * Record a decision. The caller must be an admin (checked by the route) and
 * still needs to see both documents: being an admin doesn't open every file.
 */
export async function setConflictStatus({ db }, { principals, conflictId, status, userId }) {
  assertPrincipals(principals);
  if (!z.uuid().safeParse(conflictId).success) throw notFound("That conflict doesn't exist.");
  const { rowCount } = await db.query(
    `update conflicts c
     set status = $3, decided_by = case when $3 = 'open' then null else $4::uuid end,
         decided_at = case when $3 = 'open' then null else now() end
     from documents a, documents b
     where c.id = $2 and a.id = c.document_a and b.id = c.document_b and ${MAY_SEE}`,
    [principals, conflictId, status, userId],
  );
  if (rowCount === 0) throw notFound("That conflict doesn't exist.");
  const { rows } = await db.query(`${VISIBLE_CONFLICTS} and c.id = $2`, [principals, conflictId]);
  if (rows.length === 0) throw notFound("That conflict doesn't exist."); // access was revoked in between
  return toConflict(rows[0]);
}

const toConflict = (row) => ({
  id: row.id,
  topic: row.topic,
  summary: row.summary,
  stage: row.stage,
  status: row.status,
  isSample: row.is_sample,
  detectedAt: row.detected_at,
  newer: newerSide(row.a_updated_at, row.b_updated_at),
  a: toSide(row, "a"),
  b: toSide(row, "b"),
});

const toSide = (row, side) => ({
  documentId: row[`${side}_id`],
  title: row[`${side}_title`],
  url: row[`${side}_url`],
  updatedAt: row[`${side}_updated_at`],
  claim: row[`claim_${side}`],
  text: row[`${side}_text`],
});

/** From the documents' own dates; without both we don't guess. */
function newerSide(a, b) {
  if (!a || !b) return null;
  const difference = new Date(a) - new Date(b);
  if (difference === 0) return null;
  return difference > 0 ? "a" : "b";
}
