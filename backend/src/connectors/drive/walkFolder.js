import { DriveError } from "./errors.js";
import { FOLDER } from "./fileTypes.js";
import { mapLimit } from "./mapLimit.js";

const PARALLEL_FOLDERS = 4;

/**
 * Every file under a folder, with its permissions.
 * @param {ReturnType<import("./client.js").createDriveClient>} client
 * @param {string} rootId
 * @returns {Promise<{ files: Map<string, object>, isComplete: boolean, unreadableFolders: number }>}
 *   isComplete is false when a subfolder couldn't be listed: then a file that is
 *   missing from `files` may still exist
 * @throws {DriveError} when the connected folder itself can't be listed
 */
export async function walkFolder(client, rootId) {
  const files = new Map();
  const visited = new Set([rootId]); // folders can't normally form a loop, but a loop must not hang the sync
  let unreadableFolders = 0;
  let level = [rootId];

  while (level.length > 0) {
    const lists = await mapLimit(level, PARALLEL_FOLDERS, (id) => listFolder(client, id, id === rootId));
    unreadableFolders += lists.filter((list) => list === null).length;
    const children = lists.flatMap((list) => list ?? []).filter((child) => !child.trashed);
    for (const child of children) if (child.mimeType !== FOLDER) files.set(child.id, child);
    level = [...new Set(children.filter(isOpenFolder).map((child) => child.id))].filter((id) => !visited.has(id));
    for (const id of level) visited.add(id);
  }
  return { files, isComplete: unreadableFolders === 0, unreadableFolders };
}

/** A folder with limited access can show its name to the app without its content. */
const isOpenFolder = (file) => file.mimeType === FOLDER && file.capabilities?.canListChildren !== false;

/** @returns {Promise<object[] | null>} null when a subfolder couldn't be listed */
async function listFolder(client, id, isRoot) {
  try {
    return await client.listChildren(id);
  } catch (err) {
    if (!(err instanceof DriveError) || isRoot) throw err;
    if (err.driveStatus === 404) return []; // removed while we were walking
    console.error(`[drive] folder ${id} couldn't be listed: ${err.message}`);
    return null;
  }
}
