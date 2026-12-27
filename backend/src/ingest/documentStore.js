import { toVector } from "../db/client.js";
import { roomFor } from "../shared/passages.js";

/** SQL for writing documents. Every function runs inside the caller's transaction. */

const ROWS_AT_ONCE = 200; // about a megabyte on its way to the database, most of it the vectors

/** @typedef {import("../db/client.js").Queryable} Queryable */

/**
 * Create or update the document row. This locks a new row too, so two writers
 * adding the same document take turns.
 * @returns {Promise<string>} document id
 */
export async function upsertDocument(tx, doc, access) {
  const { rows } = await tx.query(
    `insert into documents as d (source_id, external_id, kind, title, url, mime_type, owner_email, content_hash,
                                 metadata, source_updated_at, acl_status, acl_note, acl_checked_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::timestamptz, $11, $12, now())
     on conflict (source_id, external_id) do update set
       kind = excluded.kind, title = excluded.title, url = excluded.url, mime_type = excluded.mime_type,
       owner_email = excluded.owner_email, metadata = excluded.metadata,
       source_updated_at = excluded.source_updated_at,
       acl_status = excluded.acl_status, acl_note = excluded.acl_note, acl_checked_at = excluded.acl_checked_at,
       updated_at = case when d.content_hash = excluded.content_hash then d.updated_at else now() end,
       content_hash = excluded.content_hash
     returning id`,
    [
      doc.sourceId,
      doc.externalId,
      doc.kind,
      doc.title,
      doc.url ?? null,
      doc.mimeType ?? null,
      doc.ownerEmail,
      doc.contentHash,
      JSON.stringify(doc.metadata),
      doc.sourceUpdatedAt ?? null,
      access.status,
      access.note,
    ],
  );
  return rows[0].id;
}

/**
 * @param {Queryable} db
 * @param {{ lock?: boolean }} [options] lock makes other writers wait, so the answer stays true until the commit
 * @returns {Promise<{ id: string, contentHash: string, chunkCount: number } | undefined>}
 */
export async function findDocument(db, { sourceId, externalId }, { lock = false } = {}) {
  const { rows } = await db.query(
    `select id, content_hash as "contentHash", chunk_count as "chunkCount"
     from documents where source_id = $1 and external_id = $2 ${lock ? "for update" : ""}`,
    [sourceId, externalId],
  );
  return rows[0];
}

/** @param {Queryable} db @returns {Promise<{ id: string, hash: string }[]>} */
export async function storedChunks(db, documentId) {
  const { rows } = await db.query(
    "select id, chunk_hash as hash from chunks where document_id = $1 order by chunk_index",
    [documentId],
  );
  return rows;
}

/** @param {Queryable} tx @param {string[]} principals already deduplicated */
export async function replaceGrants(tx, documentId, principals) {
  await tx.query("delete from document_acl where document_id = $1 and principal <> all($2::text[])", [
    documentId,
    principals,
  ]);
  await tx.query(
    `insert into document_acl (document_id, principal) select $1::uuid, unnest($2::text[])
     on conflict do nothing`,
    [documentId, principals],
  );
}

/**
 * @param {Queryable} tx
 * @param {ReturnType<import("./planChunks.js").planChunks>} plan
 * @param {Map<string, ArrayLike<number>>} vectors by chunk hash
 */
export async function applyChunkPlan(tx, documentId, { kept, added, removedIds }, vectors) {
  await tx.query("delete from chunks where id = any($1::uuid[])", [removedIds]);
  // Positions may collide halfway through a renumbering; the unique constraint waits for the commit.
  await tx.query(
    `update chunks c set chunk_index = k.chunk_index, page = k.page
     from unnest($1::uuid[], $2::int[], $3::int[]) as k (id, chunk_index, page)
     where c.id = k.id and (c.chunk_index, c.page) is distinct from (k.chunk_index, k.page)`,
    [kept.map((c) => c.id), kept.map((c) => c.index), kept.map((c) => c.page)],
  );
  for (let start = 0; start < added.length; start += ROWS_AT_ONCE) {
    await insertChunks(tx, documentId, added.slice(start, start + ROWS_AT_ONCE), vectors);
  }
  const all = [...kept, ...added];
  await tx.query("update documents set chunk_count = $2, room = $3 where id = $1", [documentId, all.length, roomFor(all)]);
}

async function insertChunks(tx, documentId, chunks, vectors) {
  await tx.query(
    `insert into chunks (document_id, chunk_index, heading, page, text, chunk_hash, embedding)
     select $1::uuid, n.chunk_index, n.heading, n.page, n.text, n.hash, n.embedding::vector
     from unnest($2::int[], $3::text[], $4::int[], $5::text[], $6::text[], $7::text[])
       as n (chunk_index, heading, page, text, hash, embedding)`,
    [
      documentId,
      chunks.map((c) => c.index),
      chunks.map((c) => c.heading),
      chunks.map((c) => c.page),
      chunks.map((c) => c.text),
      chunks.map((c) => c.hash),
      chunks.map((c) => toVector(vectors.get(c.hash))),
    ],
  );
}
