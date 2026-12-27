import * as ingestModule from "../../ingest/ingestDocument.js";
import { readChanges } from "./changes.js";
import { DriveError } from "./errors.js";
import { FOLDER } from "./fileTypes.js";
import { indexFiles } from "./indexFiles.js";
import { applyChanges, hideEverything, settleAccess } from "./settleAccess.js";
import { countRestricted, loadKnownDocuments, loadKnownGroups, saveCursor } from "./store.js";
import { walkFolder } from "./walkFolder.js";

const MAX_LISTED_FAILURES = 20;

/**
 * Make our copy of a shared folder match Google Drive.
 *
 * Every run walks the whole folder with its permissions, so a removed grant is
 * noticed even if Google's change log never mentions it. Access is settled
 * before anything slow. If the folder can't be read at all, its files are
 * hidden from everyone but admins until a sync works again.
 *
 * @param {object} ctx
 * @param {object} source row of `sources`
 * @param {{ checkpoint?: () => void, ingest?: typeof ingestModule }} [options]
 *   checkpoint throws when this run must stop writing (see connectors/sync.js)
 * @returns {Promise<object>} counts for `last_sync_stats`
 */
export async function syncDriveSource(ctx, source, { checkpoint = () => {}, ingest = ingestModule } = {}) {
  const run = { ctx, source, checkpoint, ingest, knownGroups: await loadKnownGroups(ctx.db) };
  const { cursor, client, items, removed, skipped, unreadableFolders } = await settleOrHide(run);
  const { counts, embedded, failures } = await indexFiles({ ...run, client }, items);

  // Last on purpose: after a crash the next run reads the same changes again.
  checkpoint();
  await saveCursor(ctx.db, source.id, cursor);
  return {
    ...counts,
    removed,
    skipped,
    unreadableFolders,
    embedded,
    restricted: await countRestricted(ctx.db, source.id),
    failures: failures.slice(0, MAX_LISTED_FAILURES),
  };
}

async function settleOrHide(run) {
  try {
    return await settle(run);
  } catch (err) {
    await hide(run, err);
    throw err;
  }
}

async function settle(base) {
  const { ctx, source } = base;
  const run = { ...base, client: ctx.driveClientFor(source) };
  const root = await openRoot(run.client, source.config.folderId);
  const { changes, cursor } = await readChanges(run.client, { cursor: source.sync_cursor, driveId: root.driveId });
  const early = await applyChanges(run, changes, await loadKnownDocuments(ctx.db, source.id));
  const walk = await walkFolder(run.client, root.id);
  const settled = await settleAccess(run, walk, early.known);
  const { unreadableFolders } = walk;
  return { client: run.client, cursor, ...settled, unreadableFolders, removed: early.removed + settled.removed };
}

/** Listing a folder the app has lost can come back empty, which would look like "everything was deleted". */
export async function openRoot(client, folderId) {
  const root = await client.getFile(folderId);
  if (root.mimeType !== FOLDER) throw new DriveError("That link is a file, not a folder.", { reason: "notAFolder" });
  if (root.trashed) throw new DriveError("The connected folder is in the trash.", { reason: "folderTrashed" });
  if (root.capabilities?.canListChildren === false) {
    throw new DriveError(`The app can't see inside this folder. Share it with ${client.accountEmail} as Editor.`, {
      reason: "folderClosed",
    });
  }
  return root;
}

async function hide(run, cause) {
  try {
    run.checkpoint(); // if another run took over, its answer counts
    await hideEverything(run, await loadKnownDocuments(run.ctx.db, run.source.id));
  } catch (err) {
    console.error(`[drive] source ${run.source.id} failed (${cause.message}) and its files couldn't be hidden: ${err.message}`);
  }
}
