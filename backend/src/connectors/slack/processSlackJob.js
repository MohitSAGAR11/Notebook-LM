import { SlackError } from "./client.js";
import { JobPayload } from "./events.js";
import { refreshMembers } from "./members.js";
import { syncChannel } from "./syncSlackSource.js";
import { dropThread, refreshThread, storedThreads, threadHolding, watchThreads } from "./threads.js";
import { CHANNEL_GONE_CODES, channelPrincipal, openWorkspace } from "./workspace.js";

/**
 * Apply one stored Slack event. Events only say what to look at again; the
 * content and members always come from Slack itself, so repeats, late arrivals
 * and wrong order are harmless.
 * @param {object} ctx
 * @param {{ payload: unknown }} job row of `jobs`
 */
export async function processSlackJob(ctx, job) {
  const payload = JobPayload.parse(job.payload);
  const { rows: sources } = await ctx.db.query(
    "select * from sources where connector = 'slack' and config->>'teamId' = $1 order by created_at",
    [payload.teamId],
  );
  for (const source of sources) await applyChange(ctx, source, payload);
}

async function applyChange(ctx, source, payload) {
  if (payload.change === "channel_gone") return forgetChannel(ctx, source, payload);
  if (payload.change === "members") return applyMembers(ctx, source, payload);
  return applyThread(ctx, source, payload);
}

async function applyMembers(ctx, source, payload) {
  const { channelId, joinedUserId, leftUserId } = payload;
  const workspace = await openWorkspace(ctx, source);
  if (leftUserId === workspace.self.userId) return forgetChannel(ctx, source, payload);

  const channel = await currentChannel(workspace, channelId);
  if (!channel) return forgetChannel(ctx, source, payload);
  if (joinedUserId === workspace.self.userId) return readNewChannel(ctx, workspace, channel);
  await refreshMembers(ctx, workspace, channelId, { leftUserId: leftUserId ?? undefined });
}

async function applyThread(ctx, source, payload) {
  const { channelId, messageTs } = payload;
  const workspace = await openWorkspace(ctx, source);
  const channel = await currentChannel(workspace, channelId);
  if (!channel) return forgetChannel(ctx, source, payload);
  const threadTs = payload.threadTs ?? (await threadHolding(ctx, source, channelId, messageTs)) ?? messageTs;
  await refreshThread(ctx, workspace, channel, threadTs);
}

/** @returns {Promise<{ id: string, name: string } | null>} null when the bot can't read it any more */
async function currentChannel({ client }, channelId) {
  try {
    const channel = await client.getChannel(channelId);
    return channel.isMember && !channel.isArchived ? channel : null;
  } catch (err) {
    if (err instanceof SlackError && CHANNEL_GONE_CODES.has(err.code)) return null;
    throw err;
  }
}

async function readNewChannel(ctx, workspace, channel) {
  const watch = { ...watchThreads(workspace.source.id), checkpoint: () => {} };
  try {
    const { problems } = await syncChannel(ctx, workspace, channel, watch);
    if (problems.length > 0) throw new Error(problems.join(" "));
  } finally {
    watch.stop();
  }
}

/** Members first, so access ends even if removing the threads fails half-way. */
async function forgetChannel(ctx, source, { teamId, channelId }) {
  await ctx.db.query("delete from principal_members where source_id = $1 and principal = $2", [
    source.id,
    channelPrincipal(teamId, channelId),
  ]);
  for (const externalId of await storedThreads(ctx, source, channelId)) await dropThread(ctx, source, externalId);
}
