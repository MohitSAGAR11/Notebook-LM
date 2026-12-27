import { DriveError } from "./errors.js";

/**
 * Drive's change log, read from where the last sync stopped. It is used to
 * hide deleted files right away. Everything else is found by walking the
 * folder, because Google doesn't promise that sharing changes are in this log:
 * https://developers.google.com/workspace/drive/api/guides/about-changes
 *
 * The cursor returned here was taken before the walk, so nothing that happens
 * during a sync is missed by the next one.
 * @param {ReturnType<import("./client.js").createDriveClient>} client
 * @param {{ cursor: string | null, driveId?: string }} options
 * @returns {Promise<{ changes: object[], cursor: string }>}
 */
export async function readChanges(client, { cursor, driveId }) {
  const saved = parseCursor(cursor);
  if (saved) {
    try {
      const { changes, nextToken } = await client.listChanges(saved);
      return { changes, cursor: JSON.stringify({ ...saved, token: nextToken }) };
    } catch (err) {
      if (!isRefused(err)) throw err;
      console.warn("[drive] the saved position in the change log was refused, starting from now");
    }
  }
  return { changes: [], cursor: JSON.stringify(await startCursor(client, driveId)) };
}

/** A shared drive has its own log, which only its members can read. */
async function startCursor(client, driveId) {
  if (!driveId) return { token: await client.getStartPageToken() };
  try {
    return { driveId, token: await client.getStartPageToken({ driveId }) };
  } catch (err) {
    if (!isRefused(err)) throw err;
    return { token: await client.getStartPageToken() };
  }
}

const isRefused = (err) => err instanceof DriveError && !err.isTransient && err.driveStatus !== null && err.driveStatus !== 401;

function parseCursor(cursor) {
  if (!cursor) return null;
  try {
    const { token, driveId } = JSON.parse(cursor);
    return typeof token === "string" ? { token, driveId } : null;
  } catch {
    return null; // not one of ours: start over, which is always safe
  }
}
