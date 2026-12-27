import { assertPrincipals, isGuestAddress, isGuestColumn, visibleTo } from "../auth/principals.js";
import { sha256 } from "../ingest/chunker.js";
import { ingestDocument } from "../ingest/ingestDocument.js";
import { forbidden, HttpError, unauthorized } from "../lib/errors.js";
import { hashPassages, roomFor, textToEmbed } from "../shared/passages.js";
import { hasDatabaseRoom } from "./databaseRoom.js";
import { extensionOf } from "./fileName.js";
import {
  ALL_UPLOADS_MAX_PASSAGES,
  EASY_PASSAGES,
  EMBED_HERE_MAX,
  GUEST_EMBED_HERE_MAX,
  GUEST_LIMITS,
  pagesFor,
  UPLOAD_MAX_PASSAGES,
  UPLOADS_PER_USER,
  USER_MAX_PASSAGES,
} from "./limits.js";
import { getDocument } from "./read.js";

const UPLOAD_SOURCE_LOCK = 728_118; // arbitrary, shared by every instance of this app
const UPLOAD_SOURCE_NAME = "Uploads";
// Measured with 500 passages: the same text gives at least 0.96 in Chrome and here, the most similar other one 0.86.
const MIN_LIKENESS = 0.9;

const MIME_TYPES = Object.freeze({ ".pdf": "application/pdf", ".md": "text/markdown", ".txt": "text/plain" });

/** @typedef {{ id: string, email: string }} Owner */
/** @typedef {import("./parseUpload.js").UploadedFile} UploadedFile */

/**
 * The same person sending the same text again updates it. The user id keeps
 * two people's identical files apart, so neither learns of the other's.
 */
const externalIdOf = (user, contentHash) => `${user.id}/${contentHash}`;

/**
 * Whether a file would be accepted, before the browser spends minutes on it,
 * and whether it should make the vectors: "skip" if it needn't, "required" if
 * only it can, and "wanted" if this server could too, but slowly.
 * @param {{ user: Owner, passages: number, room: number, contentHash: string }} input
 * @returns {Promise<{ vectors: "skip" | "wanted" | "required" }>}
 */
export async function checkUpload(ctx, { user, passages, room, contentHash }) {
  if (passages > UPLOAD_MAX_PASSAGES) throw tooLong();
  const externalId = externalIdOf(user, contentHash);
  await assertRoom(ctx, user, { added: room, externalId });
  if (await isStored(ctx, externalId)) return { vectors: "skip" };
  if (passages <= EASY_PASSAGES) return { vectors: "skip" };
  return { vectors: passages <= embedHereMax(user) ? "wanted" : "required" };
}

/**
 * Store a person's file so that only they can find it. The limits are checked
 * before the file is saved, not with it, so run one upload at a time.
 * @param {object} ctx
 * @param {{ user: Owner, file: UploadedFile }} input
 * @param {{ ingest?: typeof ingestDocument }} [deps]
 * @returns {Promise<object>} the contract's `Document`
 */
export async function storeUpload(ctx, { user, file }, { ingest = ingestDocument } = {}) {
  const contentHash = hashPassages(file.chunks, sha256);
  const externalId = externalIdOf(user, contentHash);
  await assertRoom(ctx, user, { added: roomFor(file.chunks), externalId });
  if (file.vectors) await assertRightVectors(ctx, file);

  const grant = `user:${user.email}`;
  const input = {
    sourceId: await uploadSourceId(ctx),
    externalId,
    kind: "file",
    title: file.name,
    url: null,
    mimeType: MIME_TYPES[extensionOf(file.name)],
    ownerEmail: user.email,
    contentHash,
    sourceUpdatedAt: ctx.now(),
    metadata: { bytes: file.bytes },
    access: { principals: [grant], status: "ok", note: null },
  };
  const limited = { ...ctx, embedder: forShortFiles(ctx.embedder, embedHereMax(user)) };
  const { documentId } = await ingest(limited, input, { chunks: file.chunks, vectors: file.vectors });
  await assertStillHere(ctx, user, documentId);
  return getDocument(ctx, { user, principals: [grant] }, documentId);
}

/** An upload with this id has the same passages, so all their vectors are here too. */
async function isStored({ db }, externalId) {
  const { rows } = await db.query("select 1 from documents where external_id = $1", [externalId]);
  return rows.length > 0;
}

const embedHereMax = (user) => (isGuestAddress(user.email) ? GUEST_EMBED_HERE_MAX : EMBED_HERE_MAX);

/**
 * Making the vectors of a long file here would keep everyone else waiting for
 * hours. The limit is set where they are made, because what is stored already
 * can be deleted at any moment before that.
 */
const forShortFiles = (embedder, most) => ({
  ...embedder,
  embedTexts: async (texts) => {
    if (texts.length <= most) return embedder.embedTexts(texts);
    throw new HttpError(422, "That file is too long for this server to prepare. Try another browser, or a computer.", {
      code: "vectors_missing",
    });
  },
});

/**
 * Two of the vectors are made again here and compared: a browser that
 * calculates wrongly would leave its owner with a file that no question finds.
 */
async function assertRightVectors({ embedder }, { chunks, vectors }) {
  const sample = new Set([chunks[0], chunks[Math.floor(chunks.length / 2)]]);
  for (const chunk of sample) {
    const expected = await embedder.embedQuery(textToEmbed(chunk)); // both at once would take twice the memory
    if (likeness(expected, vectors.get(chunk.hash)) >= MIN_LIKENESS) continue;
    throw new HttpError(422, "This browser didn't prepare the file correctly. Try another browser, or a computer.", {
      code: "vectors_wrong",
    });
  }
}

const likeness = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);

/**
 * Someone may leave for good, or get another address, while their file is being
 * saved, and then nobody could open it. The lock makes this and the deletion
 * wait for each other, so whichever is second sees what the first did.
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
            coalesce(sum(d.room) filter (where d.owner_email = $1), 0)::int as "ownRoom",
            coalesce(sum(d.room) filter (where ${isGuestColumn("d.owner_email")}), 0)::int as "guestRoom",
            coalesce(sum(d.room), 0)::int as room
     from documents d join sources s on s.id = d.source_id
     where s.connector = 'upload' and d.external_id <> $2`,
    [user.email, externalId],
  );
  return rows[0];
}

const about = (passages) => `about ${pagesFor(passages).toLocaleString("en")} pages`;
const tooLong = () =>
  new HttpError(422, `That file has more text than fits here, ${about(UPLOAD_MAX_PASSAGES)}. Split it into smaller files.`, {
    code: "too_much_text",
  });
const uploadLimit = (message) => new HttpError(409, message, { code: "upload_limit" });
const serverFull = () =>
  uploadLimit("This server has no room for that file. Delete files you no longer need, or try a shorter one.");
const personFull = () =>
  uploadLimit(`Your files take up all the room you have here, ${about(USER_MAX_PASSAGES)}. Delete one to add another.`);
const guestFull = () =>
  uploadLimit(`Without an account there is room for ${about(GUEST_LIMITS.passages)}. Delete a file here, or try a shorter one.`);
const guestsFull = () =>
  uploadLimit("Too many people are trying their own files right now. Try again tomorrow, or look around the demo company.");

/** @param {{ added: number, externalId: string }} file the room it takes, and the id it has or will get */
async function assertRoom(ctx, user, { added, externalId }) {
  const stored = await storedUploads(ctx, user, externalId);
  const isGuest = isGuestAddress(user.email);
  if (isGuest) assertGuestRoom(stored, added);
  else assertAccountRoom(stored, added);
  const isFull = stored.room + added > ALL_UPLOADS_MAX_PASSAGES || !(await hasDatabaseRoom(ctx.db, added, { isGuest }));
  if (isFull) throw isGuest ? guestsFull() : serverFull();
}

function assertAccountRoom({ ownFiles, ownRoom }, added) {
  if (ownFiles >= UPLOADS_PER_USER) {
    throw uploadLimit(`You've reached the limit of ${UPLOADS_PER_USER} files. Delete one to add another.`);
  }
  if (ownRoom + added > USER_MAX_PASSAGES) throw personFull();
}

function assertGuestRoom({ ownFiles, ownRoom, guestRoom }, added) {
  if (ownFiles >= GUEST_LIMITS.files) {
    throw uploadLimit(`Without an account you can keep ${GUEST_LIMITS.files} files. Delete one to add another.`);
  }
  if (ownRoom + added > GUEST_LIMITS.passages) throw guestFull();
  if (guestRoom + added > GUEST_LIMITS.sharedPassages) throw guestsFull();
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
