import { createHash } from "node:crypto";
import { assertPrincipals, visibleTo } from "../auth/principals.js";
import { extractSections } from "../ingest/extract.js";
import { ingestDocument } from "../ingest/ingestDocument.js";
import { badRequest, forbidden, HttpError } from "../lib/errors.js";
import { extensionOf } from "./fileName.js";
import { UPLOAD_MAX_CHARACTERS, UPLOADS_PER_USER } from "./limits.js";
import { getDocument } from "./read.js";

const UPLOAD_SOURCE_LOCK = 728_118; // arbitrary, shared by every instance of this app
const UPLOAD_SOURCE_NAME = "Uploads";

// The browser's own MIME type is a guess and can be anything, so go by the
// extension that was checked.
const MIME_TYPES = Object.freeze({ ".pdf": "application/pdf", ".md": "text/markdown", ".txt": "text/plain" });

/**
 * Store a person's file so that only they can find it.
 * @param {object} ctx
 * @param {{ user: { id: string, email: string }, file: { name: string, buffer: Buffer } }} input name already cleaned
 * @param {{ extract?: typeof extractSections, ingest?: typeof ingestDocument }} [deps]
 * @returns {Promise<object>} the contract's `Document`
 */
export async function uploadDocument(ctx, { user, file }, { extract = extractSections, ingest = ingestDocument } = {}) {
  const contentHash = createHash("sha256").update(file.buffer).digest("hex");
  // The same person sending the same file again updates it. The user id keeps
  // two people's identical files apart, so neither learns of the other's.
  const externalId = `${user.id}/${contentHash}`;
  await assertRoomFor(ctx, user, externalId);

  const mimeType = MIME_TYPES[extensionOf(file.name)];
  const sections = await extract({ buffer: file.buffer, mimeType, fileName: file.name });
  assertReadable(sections);

  const grant = `user:${user.email}`;
  const { documentId } = await ingest(ctx, {
    sourceId: await uploadSourceId(ctx),
    externalId,
    kind: "file",
    title: file.name,
    url: null,
    mimeType,
    ownerEmail: user.email,
    sections,
    contentHash,
    sourceUpdatedAt: ctx.now(),
    metadata: { bytes: file.buffer.length },
    access: { principals: [grant], status: "ok", note: null },
  });
  return getDocument(ctx, { user, principals: [grant] }, documentId);
}

async function assertRoomFor({ db }, user, externalId) {
  const { rows } = await db.query(
    `select count(*)::int as count from documents d join sources s on s.id = d.source_id
     where s.connector = 'upload' and d.owner_email = $1 and d.external_id <> $2`,
    [user.email, externalId],
  );
  if (rows[0].count < UPLOADS_PER_USER) return;
  throw new HttpError(409, `You've reached the limit of ${UPLOADS_PER_USER} files. Delete one to add another.`, {
    code: "upload_limit",
  });
}

function assertReadable(sections) {
  const characters = sections.reduce((sum, section) => sum + section.text.length, 0);
  if (characters === 0) throw badRequest("There's no text to read in that file.");
  if (characters > UPLOAD_MAX_CHARACTERS) {
    throw badRequest("That file has more text than this server can read, about 250 pages. Split it into smaller files.");
  }
}

/** The one source all uploads share, created the first time someone uploads. */
export async function uploadSourceId({ db }) {
  const find = "select id from sources where connector = 'upload' order by created_at, id limit 1";
  const { rows: found } = await db.query(find);
  if (found[0]) return found[0].id;

  return db.tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock($1)", [UPLOAD_SOURCE_LOCK]);
    const { rows } = await tx.query(find); // someone else may have made it while we waited
    if (rows[0]) return rows[0].id;
    const { rows: created } = await tx.query(
      "insert into sources (connector, name) values ('upload', $1) returning id",
      [UPLOAD_SOURCE_NAME],
    );
    return created[0].id;
  });
}

/**
 * Delete the reader's own upload. Ownership and visibility are part of the
 * statement, so there is no gap between checking and deleting.
 * @param {import("./read.js").Reader} reader
 */
export async function deleteOwnUpload(ctx, reader, id) {
  const { rows } = await ctx.db.query(
    `delete from documents d using sources s
     where d.id = $2 and s.id = d.source_id and s.connector = 'upload' and d.owner_email = $3
       and ${visibleTo("d", "$1")} returning d.id`,
    [assertPrincipals(reader.principals), id, reader.user.email],
  );
  if (rows.length > 0) return;
  await getDocument(ctx, reader, id); // a hidden or missing document is a 404 before anything else
  throw forbidden("You can only delete files you uploaded yourself.");
}
