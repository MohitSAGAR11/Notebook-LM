import { createHash } from "node:crypto";
import { ingestDocument, removeDocument } from "../../ingest/ingestDocument.js";
import { SlackError } from "./client.js";
import { withLock } from "./locks.js";
import { mentionedUserIds, renderThread } from "./renderThread.js";
import { channelPrincipal, threadExternalId } from "./workspace.js";

/** @typedef {{ source: any, client: any, self: any, teamId: string, directory: any }} Workspace */

const watches = new Set();

/**
 * Notices threads that live events change while a sync is running, so the
 * sync's older copy never brings back a deleted message or drops a new thread.
 */
export function watchThreads(sourceId) {
  const watch = { sourceId, changed: new Set() };
  watches.add(watch);
  return { hasChanged: (externalId) => watch.changed.has(externalId), stop: () => watches.delete(watch) };
}

function markChanged(sourceId, externalId) {
  for (const watch of watches) if (watch.sourceId === sourceId) watch.changed.add(externalId);
}

const lockThread = (source, externalId, work) => withLock(`thread:${source.id}:${externalId}`, work);

/** Read one thread again and store what it says now. Used by live events. */
export function refreshThread(ctx, workspace, channel, threadTs) {
  const externalId = threadExternalId(channel.id, threadTs);
  return lockThread(workspace.source, externalId, async () => {
    markChanged(workspace.source.id, externalId);
    return storeThread(ctx, workspace, channel, threadTs, await readThread(workspace.client, channel.id, threadTs));
  });
}

/**
 * Store a thread found by a full sync.
 * @param {object | null} standalone the message itself when it has no replies, which saves a call
 */
export function syncThread(ctx, workspace, channel, threadTs, { standalone, watch }) {
  const externalId = threadExternalId(channel.id, threadTs);
  return lockThread(workspace.source, externalId, async () => {
    if (watch.hasChanged(externalId)) return { outcome: "skipped", embedded: 0 };
    const messages = standalone ? [standalone] : await readThread(workspace.client, channel.id, threadTs);
    return storeThread(ctx, workspace, channel, threadTs, messages);
  });
}

/** @returns {Promise<boolean>} true when a document was removed */
export function dropThread(ctx, source, externalId, watch) {
  return lockThread(source, externalId, async () => {
    if (watch?.hasChanged(externalId)) return false;
    return (await removeDocument(ctx, { sourceId: source.id, externalId })).removed;
  });
}

async function readThread(client, channelId, threadTs) {
  try {
    return await client.replies(channelId, threadTs);
  } catch (err) {
    if (err instanceof SlackError && err.code === "thread_not_found") return [];
    throw err;
  }
}

/** @returns {Promise<{ outcome: "added" | "updated" | "unchanged" | "removed" | "skipped", embedded: number }>} */
async function storeThread(ctx, workspace, channel, threadTs, messages) {
  const { source, self, directory } = workspace;
  const externalId = threadExternalId(channel.id, threadTs);
  const people = await directory.people(mentionedUserIds(messages));
  const thread = renderThread({ messages, people, self, channelName: channel.name });
  if (!thread) {
    const { removed } = await removeDocument(ctx, { sourceId: source.id, externalId });
    return { outcome: removed ? "removed" : "skipped", embedded: 0 };
  }

  const isKnown = await isStored(ctx, source, externalId);
  const { changed, embedded } = await ingestDocument(ctx, toDocument(workspace, channel, threadTs, thread));
  if (!isKnown) return { outcome: "added", embedded };
  return { outcome: changed ? "updated" : "unchanged", embedded };
}

function toDocument({ source, self, teamId }, channel, threadTs, thread) {
  const heading = `#${channel.name}`;
  return {
    sourceId: source.id,
    externalId: threadExternalId(channel.id, threadTs),
    kind: "thread",
    title: thread.title,
    url: self.url ? `${self.url}archives/${channel.id}/p${threadTs.replace(".", "")}` : null,
    mimeType: null,
    ownerEmail: null,
    sections: [{ heading, page: null, text: thread.text }],
    contentHash: createHash("sha256").update(JSON.stringify([thread.title, thread.text])).digest("hex"),
    sourceUpdatedAt: thread.updatedAt,
    metadata: {
      teamId,
      channelId: channel.id,
      channelName: channel.name,
      threadTs,
      author: thread.author,
      excerpt: thread.excerpt,
      messageTs: thread.messageTs,
    },
    // Only the channel: whoever is in it now can read it, and nobody else.
    access: { principals: [channelPrincipal(teamId, channel.id)], status: "ok", note: null },
  };
}

async function isStored(ctx, source, externalId) {
  const { rows } = await ctx.db.query("select 1 from documents where source_id = $1 and external_id = $2", [
    source.id,
    externalId,
  ]);
  return rows.length > 0;
}

/** External ids of the stored threads of a channel, or of the whole source. */
export async function storedThreads(ctx, source, channelId = null) {
  const { rows } = await ctx.db.query(
    `select external_id as id from documents
     where source_id = $1 and kind = 'thread' and ($2::text is null or split_part(external_id, ':', 1) = $2)`,
    [source.id, channelId],
  );
  return rows.map((row) => row.id);
}

/** Slack's deletion event names only the message, so look up the thread that held it. */
export async function threadHolding(ctx, source, channelId, messageTs) {
  const { rows } = await ctx.db.query(
    `select metadata->>'threadTs' as ts from documents
     where source_id = $1 and kind = 'thread' and split_part(external_id, ':', 1) = $2
       and metadata->'messageTs' @> to_jsonb($3::text)`,
    [source.id, channelId, messageTs],
  );
  return rows[0]?.ts ?? null;
}
