/** What we already know about a source's files. For sync jobs only: nothing here is filtered by reader. */

/**
 * @typedef {object} KnownDocument
 * @property {string} id
 * @property {string} externalId
 * @property {string} title
 * @property {string | null} url
 * @property {Date | null} sourceUpdatedAt
 * @property {{ revision?: string, problem?: string }} metadata
 * @property {import("./permissions.js").Access} access as stored now
 * @property {import("./permissions.js").Access} accessAtStart as stored when the sync began
 */

/** @returns {Promise<Map<string, KnownDocument>>} by Drive file id */
export async function loadKnownDocuments(db, sourceId) {
  const { rows } = await db.query(
    `select d.id, d.external_id, d.title, d.url, d.source_updated_at, d.metadata, d.acl_status, d.acl_note,
            coalesce(array_agg(acl.principal) filter (where acl.principal is not null), '{}') as principals
     from documents d left join document_acl acl on acl.document_id = d.id
     where d.source_id = $1 group by d.id`,
    [sourceId],
  );
  return new Map(rows.map((row) => [row.external_id, toKnownDocument(row)]));
}

function toKnownDocument(row) {
  const access = { status: row.acl_status, principals: row.principals, note: row.acl_note };
  return {
    id: row.id,
    externalId: row.external_id,
    title: row.title,
    url: row.url,
    sourceUpdatedAt: row.source_updated_at,
    metadata: row.metadata,
    access,
    accessAtStart: access,
  };
}

/** Groups whose members some source has recorded. @returns {Promise<Set<string>>} */
export async function loadKnownGroups(db) {
  const { rows } = await db.query("select distinct principal from principal_members where principal like 'group:%'");
  return new Set(rows.map((row) => row.principal));
}

/** Title, link and date can change without the content changing. */
export async function updateDetails(db, documentId, { title, url, sourceUpdatedAt }) {
  await db.query("update documents set title = $2, url = $3, source_updated_at = $4 where id = $1", [
    documentId,
    title,
    url,
    sourceUpdatedAt,
  ]);
}

export async function markAccessChecked(db, documentIds) {
  await db.query("update documents set acl_checked_at = now() where id = any($1::uuid[])", [documentIds]);
}

export async function countRestricted(db, sourceId) {
  const { rows } = await db.query(
    "select count(*)::int as count from documents where source_id = $1 and acl_status = 'unreadable'",
    [sourceId],
  );
  return rows[0].count;
}

export async function saveCursor(db, sourceId, cursor) {
  await db.query("update sources set sync_cursor = $2 where id = $1", [sourceId, cursor]);
}
