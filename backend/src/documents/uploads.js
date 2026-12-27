import { createHash } from "node:crypto";
import { assertPrincipals, isGuestAddress, isGuestColumn, visibleTo } from "../auth/principals.js";
import { chunkSections } from "../ingest/chunker.js";
import { extractSections } from "../ingest/extract.js";
import { ingestDocument } from "../ingest/ingestDocument.js";
import { TOO_MUCH_TEXT } from "../ingest/limits.js";
import { badRequest, forbidden, HttpError, unauthorized } from "../lib/errors.js";
import { extensionOf } from "./fileName.js";
import {
  ALL_UPLOADS_MAX_PASSAGES,
  GUEST_LIMITS,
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
  const isGuest = isGuestAddress(user.email);
  if (isGuest) assertGuestRoom(stored);
  else assertRoomFor(stored);

  const mimeType = MIME_TYPES[extensionOf(file.name)];
  const maxCharacters = isGuest ? GUEST_LIMITS.characters : UPLOAD_MAX_CHARACTERS;
  const sections = await extract({ buffer: file.buffer, mimeType, fileName: file.name, maxCharacters }).catch((err) => {
    // A guest's room is for all their files together, so splitting this one wouldn't help.
    throw isGuest && err.code === TOO_MUCH_TEXT ? guestFull() : err;
  });
  assertFits(sections, stored, { isGuest });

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
  await assertStillHere(ctx, user, documentId);
  return getDocument(ctx, { user, principals: [grant] }, documentId);
}

/**
 * Someone may leave for good, or get another address, while their file is being
 * read, and then nobody could open it. The lock makes this
 * and the deletion wait for each other, so whichever is second sees what the first did.
 */
async function assertStillHere({ db }, user, documentId) {
  const isHere = await db.tx(async (tx) => {
    const { rows } = await tx.query("select 1 from users where id = $1 and email = $2 for share", [user.id, user.email]);
    if (rows.length === 0) await tx.query("delete from documents where id = $1", [documentId]);
    return rows.length > 0;
  });
  if (!isHere) throw unauthorized("Your visit or account has ended or changed, so that file wasn't kept.");
}

/** What is stored already, apart from an older copy of this file, which will be replaced. */
async function storedUploads({ db }, user, externalId) {
  const { rows } = await db.query(
    `select count(*) filter (where d.owner_email = $1)::int as "ownFiles",
            coalesce(sum(d.chunk_count) filter (where d.owner_email = $1), 0)::int as "ownPassages",
            coalesce(sum(d.chunk_count) filter (where ${isGuestColumn("d.owner_email")}), 0)::int as "guestPassages",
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

const guestFull = () =>
  uploadLimit("Without an account there is room for about 50 pages. Delete a file here, or try a shorter one.");
const guestsFull = () =>
  uploadLimit("Too many people are trying their own files right now. Try again tomorrow, or look around the demo company.");

function assertRoomFor({ ownFiles, ownPassages, passages }) {
  if (ownFiles >= UPLOADS_PER_USER) {
    throw uploadLimit(`You've reached the limit of ${UPLOADS_PER_USER} files. Delete one to add another.`);
  }
  if (ownPassages >= USER_MAX_PASSAGES) throw personFull();
  if (passages >= ALL_UPLOADS_MAX_PASSAGES) throw serverFull();
}

function assertGuestRoom({ ownFiles, ownPassages, guestPassages, passages }) {
  if (ownFiles >= GUEST_LIMITS.files) {
    throw uploadLimit(`Without an account you can keep ${GUEST_LIMITS.files} files. Delete one to add another.`);
  }
  if (ownPassages >= GUEST_LIMITS.passages) throw guestFull();
  if (guestPassages >= GUEST_LIMITS.sharedPassages || passages >= ALL_UPLOADS_MAX_PASSAGES) throw guestsFull();
}

function assertFits(sections, stored, { isGuest }) {
  const tooManySections = () =>
    new HttpError(422, "That file has too many separate sections for this server. Split it into smaller files.");
  if (sections.length > UPLOAD_MAX_PASSAGES) throw tooManySections(); // each is at least one passage
  const passages = chunkSections(sections).length;
  if (passages === 0) throw badRequest("There's no text to read in that file.");
  if (isGuest) return assertFitsGuest(passages, stored);
  if (passages > UPLOAD_MAX_PASSAGES) throw tooManySections();
  if (stored.ownPassages + passages > USER_MAX_PASSAGES) throw personFull();
  if (stored.passages + passages > ALL_UPLOADS_MAX_PASSAGES) throw serverFull();
}

function assertFitsGuest(added, { ownPassages, guestPassages, passages }) {
  if (ownPassages + added > GUEST_LIMITS.passages) throw guestFull();
  const isFull = guestPassages + added > GUEST_LIMITS.sharedPassages || passages + added > ALL_UPLOADS_MAX_PASSAGES;
  if (isFull) throw guestsFull();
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
