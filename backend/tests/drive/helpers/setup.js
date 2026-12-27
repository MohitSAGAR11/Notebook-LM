import { visibleTo } from "../../../src/auth/principals.js";
import { createDriveClient } from "../../../src/connectors/drive/client.js";
import { syncDriveSource } from "../../../src/connectors/drive/syncDriveSource.js";
import { testCtx } from "../../helpers/fakes.js";
import { addSource } from "../../helpers/seed.js";
import { createFakeDrive, GOOGLE_DOC, SERVICE_ACCOUNT_JSON } from "./fakeDrive.js";

/** A connected, empty folder called "root-folder", and shortcuts to sync it and look at the result. */
export async function connectedFolder(db, { drive = createFakeDrive(), driveId, now, wrapClient = (client) => client } = {}) {
  drive.folder("root-folder", { name: "Company", driveId, owner: "owner@x.com" });
  const ctx = testCtx({
    db,
    ...(now && { now }),
    driveClientFor: () =>
      wrapClient(createDriveClient({ credentials: SERVICE_ACCOUNT_JSON, fetch: drive.fetch, sleep: async () => {} })),
  });
  const { id } = await addSource(db, { connector: "drive", config: { folderId: "root-folder" } });
  const source = async () => (await db.query("select * from sources where id = $1", [id])).rows[0];

  return {
    ctx,
    drive,
    sourceId: id,
    source,
    sync: async (options) => syncDriveSource(ctx, await source(), options),
    /** Titles a person can find, through the same condition the app uses. */
    seenBy: async (...principals) => {
      const { rows } = await db.query(`select title from documents d where d.source_id = $2 and ${visibleTo("d", "$1")} order by title`, [principals, id]);
      return rows.map((row) => row.title);
    },
    /** Text a person can find. */
    textSeenBy: async (...principals) => {
      const { rows } = await db.query(
        `select c.text from chunks c join documents d on d.id = c.document_id where d.source_id = $2 and ${visibleTo("d", "$1")} order by c.text`,
        [principals, id],
      );
      return rows.map((row) => row.text);
    },
    document: async (externalId) =>
      (await db.query("select * from documents where source_id = $1 and external_id = $2", [id, externalId])).rows[0],
  };
}

/** A Google Doc directly in the connected folder. */
export const doc = (text, options = {}) => ({ parent: "root-folder", mimeType: GOOGLE_DOC, text, ...options });

export const ANA = "user:ana@x.com";
export const BEN = "user:ben@x.com";
export const OWNER = "user:owner@x.com";

/** Collect console output instead of printing it. */
export async function quietly(work) {
  const lines = [];
  const original = { warn: console.warn, error: console.error };
  console.warn = console.error = (...args) => lines.push(args.join(" "));
  try {
    return { result: await work(), lines };
  } finally {
    Object.assign(console, original);
  }
}
