import { createHash } from "node:crypto";
import { assertPrincipals, visibleTo } from "../auth/principals.js";
import { chunkSections } from "../ingest/chunker.js";
import { extractSections } from "../ingest/extract.js";
import { ingestDocument } from "../ingest/ingestDocument.js";
import { badRequest, forbidden, HttpError } from "../lib/errors.js";
import { extensionOf } from "./fileName.js";
import {
  ALL_UPLOADS_MAX_PASSAGES,
  UPLOAD_MAX_CHARACTERS,
  UPLOAD_MAX_PASSAGES,
  UPLOADS_PER_USER,
  USER_MAX_PASSAGES,
} from "./limits.js";
import { getDocument } from "./read.js";

const UPLOAD_SOURCE_LOCK = 728_118; // arbitrary, shared by every instance of this app
const UPLOAD_SOURCE_NAME = "Uploads";

// The browser's own MIME type is a guess and can be anything, so go by the
// extension that was checked.
const MIME_TYPES = Object.freeze({ ".pdf": "application/pdf", ".md": "text/markdown", ".txt": "text/plain" });

/**
 * Store a person's file so that only they can find it. The limits are checked
 * before the file is saved, not with it, so run one upload at a time.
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
  const stored = await storedUploads(ctx, user, externalId);
  assertRoomFor(stored);

  const mimeType = MIME_TYPES[extensionOf(file.name)];
  const maxCharacters = UPLOAD_MAX_CHARACTERS;
  const sections = await extract({ buffer: file.buffer, mimeType, fileName: file.name, maxCharacters });
  assertFits(sections, stored);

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

/** What is stored already, apart from an older copy of this file, which will be replaced. */
async function storedUploads({ db }, user, externalId) {
  const { rows } = await db.query(
    `select count(*) filter (where d.owner_email = $1)::int as "ownFiles",
            coalesce(sum(d.chunk_count) filter (where d.owner_email = $1), 0)::int as "ownPassages",
            coalesce(sum(d.chunk_count), 0)::int as passages
     from documents d join sources s on s.id = d.source_id
     where s.connector = 'upload' and d.external_id <> $2`,
    [user.email, externalId],
  );
  return rows[0];
}

const uploadLimit = (message) => new HttpError(409, message, { code: "upload_limit" });
const serverFull = () =>
  uploadLimit("This server has no room for that file. Delete files you no longer need, or try a shorter one.");

const personFull = () => uploadLimit("Your files take up all the room you have here. Delete one to add another.");

function assertRoomFor({ ownFiles, ownPassages, passages }) {
  if (ownFiles >= UPLOADS_PER_USER) {
    throw uploadLimit(`You've reached the limit of ${UPLOADS_PER_USER} files. Delete one to add another.`);
  }
  if (ownPassages >= USER_MAX_PASSAGES) throw personFull();
  if (passages >= ALL_UPLOADS_MAX_PASSAGES) throw serverFull();
}

function assertFits(sections, stored) {
  const tooManySections = () =>
    new HttpError(422, "That file has too many separate sections for this server. Split it into smaller files.");
  if (sections.length > UPLOAD_MAX_PASSAGES) throw tooManySections(); // each is at least one passage
  const passages = chunkSections(sections).length;
  if (passages === 0) throw badRequest("There's no text to read in that file.");
  if (passages > UPLOAD_MAX_PASSAGES) throw tooManySections();
  if (stored.ownPassages + passages > USER_MAX_PASSAGES) throw personFull();
  if (stored.passages + passages > ALL_UPLOADS_MAX_PASSAGES) throw serverFull();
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
