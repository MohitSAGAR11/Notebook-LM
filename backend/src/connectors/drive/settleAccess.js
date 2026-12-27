import { DriveError } from "./errors.js";
import { isReadable, revisionOf } from "./fileTypes.js";
import { mapLimit } from "./mapLimit.js";
import { mapPermissions, narrowestAccess, sameAccess, unreadableAccess } from "./permissions.js";
import { markAccessChecked } from "./store.js";

const PARALLEL_CHECKS = 4;
const NOT_CHECKED_NOTE =
  "Google Drive couldn't be read during the last sync, so only admins can see this until a sync works again.";

/**
 * The first half of a sync: bring every stored file's permissions up to date,
 * before any slow download. When a file's content has changed too, the old text
 * is still stored here, so new readers have to wait for the new text: they may
 * have been given access because something was taken out.
 *
 * @typedef {import("./store.js").KnownDocument} KnownDocument
 * @typedef {{ file: object, doc: KnownDocument | null, isAccessChanged: boolean, needsContent: boolean }} Item
 */

/** Who can read a file right now. @returns {Promise<import("./permissions.js").Access>} */
export async function accessFor(run, file) {
  const options = { now: run.ctx.now(), knownGroups: run.knownGroups, ownEmail: run.client.accountEmail };
  if (file.permissions || !file.driveId) return mapPermissions(file.permissions, options);
  // Files in a shared drive never carry their permissions; they have to be asked for.
  try {
    return mapPermissions(await run.client.listPermissions(file.id), options);
  } catch (err) {
    if (!(err instanceof DriveError)) throw err;
    console.warn(`[drive] permissions of file ${file.id} couldn't be read: ${err.message}`);
    return err.isTransient ? unreadableAccess(NOT_CHECKED_NOTE) : unreadableAccess();
  }
}

/**
 * Act on the change log first, because it is the fastest way to hear about
 * deleted files. It may only take access away; the walk decides the rest.
 * @param {Map<string, KnownDocument>} known
 * @returns {Promise<{ known: Map<string, KnownDocument>, removed: number }>}
 */
export async function applyChanges(run, changes, known) {
  const remaining = new Map(known);
  for (const { fileId, removed, file } of changes) {
    const doc = remaining.get(fileId);
    if (!doc) continue;
    if (file?.trashed || (removed && !file)) {
      await remove(run, doc);
      remaining.delete(fileId);
    } else if (file && !file.driveId) {
      const access = narrowestAccess(doc.access, await accessFor(run, file));
      await storeAccess(run, doc, access);
      remaining.set(fileId, { ...doc, access });
    }
  }
  return { known: remaining, removed: known.size - remaining.size };
}

/**
 * @param {{ files: Map<string, object>, isComplete: boolean }} walk
 * @param {Map<string, KnownDocument>} known
 * @returns {Promise<{ items: Item[], removed: number, skipped: number }>}
 */
export async function settleAccess(run, walk, known) {
  const files = [...walk.files.values()].filter(isReadable);
  const wanted = new Set(files.map((file) => file.id));
  let removed = 0;
  for (const doc of [...known.values()].filter((d) => !wanted.has(d.externalId))) {
    // Missing from a partial walk proves nothing: keep the text, but hide it.
    const isGone = walk.isComplete || walk.files.has(doc.externalId);
    if (isGone) removed += await remove(run, doc);
    else await storeAccess(run, doc, unreadableAccess(NOT_CHECKED_NOTE));
  }

  const items = await mapLimit(files, PARALLEL_CHECKS, (file) => settleFile(run, file, known.get(file.id) ?? null));
  await markAccessChecked(run.ctx.db, items.flatMap(({ doc }) => (doc ? [doc.id] : [])));
  return { items, removed, skipped: walk.files.size - files.length };
}

async function settleFile(run, file, doc) {
  if (!doc) return { file, doc, isAccessChanged: false, needsContent: true };
  const access = await accessFor(run, file);
  const needsContent = doc.metadata.revision !== revisionOf(file);
  await storeAccess(run, doc, needsContent ? narrowestAccess(doc.access, access) : access);
  return { file, doc, isAccessChanged: !sameAccess(doc.accessAtStart, access), needsContent };
}

/** Nothing could be checked, so nothing keeps the access it had. */
export async function hideEverything(run, known) {
  await mapLimit([...known.values()], PARALLEL_CHECKS, (doc) =>
    storeAccess(run, doc, unreadableAccess(NOT_CHECKED_NOTE)),
  );
}

async function storeAccess(run, doc, access) {
  if (sameAccess(doc.access, access)) return;
  run.checkpoint();
  await run.ingest.setDocumentAccess(run.ctx, { documentId: doc.id, access });
}

/** @returns {Promise<number>} how many were removed */
async function remove(run, doc) {
  run.checkpoint();
  const { removed } = await run.ingest.removeDocument(run.ctx, { sourceId: run.source.id, externalId: doc.externalId });
  return removed ? 1 : 0;
}
