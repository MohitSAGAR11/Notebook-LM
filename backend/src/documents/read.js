import { z } from "zod";
import { assertPrincipals, visibleTo } from "../auth/principals.js";
import { notFound } from "../lib/errors.js";
import { canSeeSharing, describeAccess, isOwnedBy } from "./access.js";

// Far above what one workspace holds; hitting it is logged, not hidden.
const LIST_LIMIT = 2000;

const HIDDEN_OR_MISSING = "That document doesn't exist, or you don't have access to it.";

/** Hidden and missing documents must look the same: always answer with this. */
export const documentNotFound = () => notFound(HIDDEN_OR_MISSING);

/** @returns {string} the id; one that isn't a UUID can't exist, so it is a plain "not found" */
export function parseDocumentId(raw) {
  const { data } = z.guid().safeParse(raw);
  if (!data) throw documentNotFound();
  return data;
}

const SELECT_DOCUMENT = `
  select d.id, d.title, d.url, s.connector, d.kind, s.name as source_name, d.chunk_count, d.owner_email,
         d.acl_status, d.acl_note, d.metadata->>'channelName' as channel_name,
         coalesce(d.source_updated_at, d.updated_at) as updated_at,
         array(select a.principal from document_acl a where a.document_id = d.id) as grants
  from documents d join sources s on s.id = d.source_id
  where ${visibleTo("d", "$1")}`;

/** @typedef {{ user: { email: string }, principals: string[] }} Reader */

/** Every document the reader may see, newest first. @param {Reader} reader */
export async function listDocuments({ db }, reader) {
  const { rows } = await db.query(`${SELECT_DOCUMENT} order by updated_at desc, d.id limit $2`, [
    assertPrincipals(reader.principals),
    LIST_LIMIT,
  ]);
  if (rows.length === LIST_LIMIT) console.warn(`[documents] the list was cut at ${LIST_LIMIT}`);
  return rows.map((row) => toDocument(row, reader));
}

/** One document, or the shared 404. @param {Reader} reader @param {string} id */
export async function getDocument({ db }, reader, id) {
  const { rows } = await db.query(`${SELECT_DOCUMENT} and d.id = $2`, [assertPrincipals(reader.principals), id]);
  if (rows.length === 0) throw documentNotFound();
  return toDocument(rows[0], reader);
}

/** One document with its passages in reading order. @param {Reader} reader @param {string} id */
export async function readDocument(ctx, reader, id) {
  const document = await getDocument(ctx, reader, id);
  const { rows: passages } = await ctx.db.query(
    `select c.id, c.chunk_index as index, c.heading, c.page, c.text
     from chunks c join documents d on d.id = c.document_id
     where d.id = $2 and ${visibleTo("d", "$1")}
     order by c.chunk_index`,
    [reader.principals, id],
  );
  return { document, passages };
}

/** The contract's `Document`, as this reader may see it. */
function toDocument(row, reader) {
  const sharing = { grants: row.grants, ownerEmail: row.owner_email, channelName: row.channel_name ?? undefined };
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    connector: row.connector,
    kind: row.kind,
    sourceName: row.source_name,
    updatedAt: row.updated_at,
    chunkCount: row.chunk_count,
    access: describeAccess(sharing, reader),
    aclStatus: row.acl_status,
    aclNote: canSeeSharing(row.owner_email, reader) ? row.acl_note : null, // may name groups
    isMine: isOwnedBy(row.owner_email, reader),
  };
}
