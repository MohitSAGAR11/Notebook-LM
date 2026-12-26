import { randomUUID } from "node:crypto";
import { z } from "zod";
import { secretBoxFor } from "../lib/crypto.js";
import { badRequest, HttpError, notFound, parseInput, unavailable } from "../lib/errors.js";
import { parseServiceAccount } from "./drive/credentials.js";
import { DriveError } from "./drive/errors.js";
import { folderIdFrom } from "./drive/fileTypes.js";
import { openRoot } from "./drive/syncDriveSource.js";
import { createSlackClient } from "./slack/client.js";

const MAX_NAME = 80;
const MAX_KEY_FILE = 10_000;
const MAX_TOKEN = 300;
const CONNECTED = ["drive", "slack"]; // uploads and the demo company are managed elsewhere

const NameSchema = z.string().trim().min(1, "Give this source a name.").max(MAX_NAME);
const DriveSchema = z.object({
  name: NameSchema,
  folderId: z
    .string()
    .transform(folderIdFrom)
    .refine((id) => id !== null, "Paste the folder's link from Google Drive, or its id."),
  serviceAccountJson: z.string().trim().max(MAX_KEY_FILE).optional(),
});
const SlackSchema = z.object({ name: NameSchema, botToken: z.string().trim().max(MAX_TOKEN).optional() });

// Named one by one so the sealed credentials are never read here, let alone returned.
// Whether a sync is still running is decided by the database's clock, which also set the lease.
const PUBLIC_COLUMNS = `id, connector, name, config, status, last_error, last_synced_at, last_sync_stats,
  (status = 'syncing' and coalesce((last_sync_stats #>> '{lease,until}')::timestamptz, '-infinity') < now()) as is_interrupted`;
const INTERRUPTED = "The last sync stopped before it finished. Sync again to complete it.";

/** Everything a source holds, without credentials. For admins only: names of folders are content too. */
export async function listSources(ctx) {
  const { rows } = await ctx.db.query(`select ${PUBLIC_COLUMNS} from sources order by created_at, id`);
  return rows.map(toPublicSource);
}

export async function getSource(ctx, sourceId) {
  const { rows } = isUuid(sourceId)
    ? await ctx.db.query(`select ${PUBLIC_COLUMNS} from sources where id = $1`, [sourceId])
    : { rows: [] };
  if (rows.length === 0) throw notFound("That source doesn't exist. It may have been removed.");
  return toPublicSource(rows[0]);
}

function toPublicSource(row) {
  const { lease: _lease, ...stats } = row.last_sync_stats ?? {};
  return {
    id: row.id,
    connector: row.connector,
    name: row.name,
    status: row.is_interrupted ? "error" : row.status,
    lastError: row.is_interrupted ? INTERRUPTED : row.last_error,
    lastSyncedAt: row.last_synced_at,
    stats: Object.keys(stats).length > 0 ? stats : null,
    ...(row.connector === "drive" && { serviceAccountEmail: row.config.serviceAccountEmail ?? null }),
  };
}

/** The address to share folders with when no key is pasted. Null when the server has no usable key. */
export function defaultAccountEmail({ config }) {
  if (!config.googleServiceAccountJson) return null;
  try {
    return parseServiceAccount(config.googleServiceAccountJson).email;
  } catch (err) {
    console.warn(`[sources] GOOGLE_SERVICE_ACCOUNT_JSON can't be used: ${err.message}`);
    return null;
  }
}

/**
 * Connect a Drive folder. The folder is opened first, so a mistake shows up
 * now and not as an empty source later.
 * @param {{ createdBy?: string | null }} [options]
 */
export async function createDriveSource(ctx, input, { createdBy = null } = {}) {
  const { name, folderId, serviceAccountJson } = parseInput(DriveSchema, input);
  if (serviceAccountJson) parseServiceAccount(serviceAccountJson);
  await assertNotConnected(ctx, "drive", "folderId", folderId, "This folder is already connected.");

  const id = randomUUID();
  const draft = { id, connector: "drive", config: { folderId }, credentials_sealed: seal(ctx, id, serviceAccountJson) };
  const client = ctx.driveClientFor(draft);
  const folder = await openForSetup(client, folderId);
  const config = { folderId, folderName: folder.name, serviceAccountEmail: client.accountEmail };
  return insertSource(ctx, { ...draft, name, config, createdBy });
}

async function openForSetup(client, folderId) {
  const folder = await openRoot(client, folderId).catch((err) => {
    if (!(err instanceof DriveError) || err.isTransient) throw err;
    if (err.driveStatus !== 404) throw badRequest(err.message, { code: "drive_refused" });
    throw badRequest(`Google Drive can't find that folder. Share it with ${client.accountEmail} as Editor, then try again.`, {
      code: "folder_not_shared",
    });
  });
  // In a shared drive a folder's sharing is reserved for managers, but files can still be checked.
  if (!folder.driveId && folder.capabilities?.canShare !== true) {
    throw badRequest(
      `The app can open this folder but can't see who it is shared with. Make ${client.accountEmail} an Editor, ` +
        "and let editors change permissions in the folder's sharing settings.",
      { code: "permissions_hidden" },
    );
  }
  return folder;
}

/** @param {{ createdBy?: string | null, createClient?: typeof createSlackClient }} [options] */
export async function createSlackSource(ctx, input, { createdBy = null, createClient = createSlackClient } = {}) {
  const { name, botToken } = parseInput(SlackSchema, input);
  const token = botToken || ctx.config.slack.botToken;
  if (!token) throw unavailable("There is no Slack token. Paste a bot token, or set SLACK_BOT_TOKEN on the server.");

  const id = randomUUID();
  const credentials = seal(ctx, id, botToken); // before calling Slack, so a missing ENCRYPTION_KEY fails first
  const { teamId, teamName } = await createClient({ token }).authTest().catch((err) => {
    console.warn(`[sources] Slack refused a new source: ${err.message}`);
    throw badRequest(
      err.isOutcomeUnknown
        ? "Slack couldn't be reached. Try again in a minute."
        : "Slack didn't accept that bot token. Copy it again from OAuth & Permissions in your Slack app.",
      { code: "slack_refused" },
    );
  });
  await assertNotConnected(ctx, "slack", "teamId", teamId, "This Slack workspace is already connected.");
  return insertSource(ctx, {
    id,
    connector: "slack",
    name,
    config: { teamId, teamName },
    credentials_sealed: credentials,
    createdBy,
  });
}

/** Removes the source with its documents, passages and memberships. Nothing changes in Drive or Slack. */
export async function deleteSource(ctx, sourceId) {
  const source = await getSource(ctx, sourceId);
  if (!CONNECTED.includes(source.connector)) throw badRequest("Only Google Drive and Slack sources can be removed here.");
  await ctx.db.query("delete from sources where id = $1", [sourceId]);
}

/** Bound to the source id: a sealed value copied to another source doesn't open. */
const seal = (ctx, id, secret) => (secret ? secretBoxFor(ctx.config).seal(secret, id) : null);

/** Two copies of one folder would give two copies of every answer. */
async function assertNotConnected(ctx, connector, key, value, message) {
  const { rows } = await ctx.db.query("select 1 from sources where connector = $1 and config ->> $2 = $3", [connector, key, value]);
  if (rows.length > 0) throw new HttpError(409, message, { code: "already_connected" });
}

async function insertSource(ctx, { id, connector, name, config, credentials_sealed: sealed, createdBy }) {
  await ctx.db.query(
    "insert into sources (id, connector, name, config, credentials_sealed, created_by) values ($1, $2, $3, $4, $5, $6)",
    [id, connector, name, JSON.stringify(config), sealed, createdBy],
  );
  return getSource(ctx, id);
}

const isUuid = (value) => z.uuid().safeParse(value).success;
