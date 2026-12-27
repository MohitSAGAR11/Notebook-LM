import { visibleTo } from "../auth/principals.js";

const MAX_THREADS = 200;

/** Demo people are shared by every visitor, so they never get near a real workspace. */
const connectorsFor = (user) => (user.isDemo ? ["demo"] : ["slack", "demo"]);

/** SQL condition: a thread of that channel, for one source. Demo and synced threads store the same metadata. */
export const isThreadIn = (alias, channelId) => `(${alias}.kind = 'thread' and ${alias}.metadata->>'channelId' = ${channelId})`;

/** SQL condition: this document is that thread. */
export const isThread = (alias, channelId, threadTs) =>
  `(${isThreadIn(alias, channelId)} and ${alias}.metadata->>'threadTs' = ${threadTs})`;

/** @returns {Promise<{ source: object, documentId: string, channel: { id: string, name: string } } | null>} */
export async function findThread(ctx, { user, principals, sourceId, channelId, threadTs }) {
  const { rows } = await ctx.db.query(
    `select d.id, d.metadata, to_jsonb(s) as source
     from documents d join sources s on s.id = d.source_id
     where s.id = $2 and s.connector = any($3::text[]) and ${isThread("d", "$4", "$5")} and ${visibleTo("d", "$1")}`,
    [principals, sourceId, connectorsFor(user), channelId, threadTs],
  );
  const [row] = rows;
  if (!row) return null;
  return { source: row.source, documentId: row.id, channel: { id: channelId, name: row.metadata.channelName ?? channelId } };
}

/** Channels with their latest threads, both limited to what this person can see. */
export async function listChannels(ctx, { user, principals }) {
  const { rows } = await ctx.db.query(
    `select d.source_id, d.title, d.metadata
     from documents d join sources s on s.id = d.source_id
     where s.connector = any($2::text[]) and d.kind = 'thread' and d.metadata ? 'threadTs' and ${visibleTo("d", "$1")}
     order by d.source_updated_at desc nulls last, d.id limit $3`,
    [principals, connectorsFor(user), MAX_THREADS],
  );
  const channels = new Map();
  for (const row of rows) {
    const { channelId, channelName, threadTs, excerpt, author } = row.metadata;
    const key = `${row.source_id}/${channelId}`;
    const channel = channels.get(key) ?? { sourceId: row.source_id, id: channelId, name: channelName ?? channelId, threads: [] };
    const thread = { ts: threadTs, excerpt: excerpt ?? row.title, author: author ?? "" };
    channels.set(key, { ...channel, threads: [...channel.threads, thread] });
  }
  return [...channels.values()].sort((a, b) => a.name.localeCompare(b.name));
}
