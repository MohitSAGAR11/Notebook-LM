import { HttpError } from "../../lib/errors.js";
import { SlackError } from "./client.js";
import { keepOnlyChannels, refreshMembers } from "./members.js";
import { dropThread, storedThreads, syncThread, watchThreads } from "./threads.js";
import { channelPrincipal, openWorkspace, parseThreadId } from "./workspace.js";

const NO_CHANGES = Object.freeze({
  added: 0,
  updated: 0,
  removed: 0,
  unchanged: 0,
  embedded: 0,
  restricted: 0, // threads nobody can see because the channel's members couldn't be read
  membersWithoutEmail: 0,
});

const add = (a, b) => Object.fromEntries(Object.keys(NO_CHANGES).map((key) => [key, (a[key] ?? 0) + (b[key] ?? 0)]));

const always = () => {};

/**
 * Read every channel the bot is in, from scratch: threads that are gone are
 * removed and memberships replaced. Throws when part of it couldn't be read,
 * after doing the rest, with the counts on `error.stats`.
 * @param {object} ctx
 * @param {object} source row of `sources`
 * @param {{ checkpoint?: () => void }} [options] throws once this run has lost its turn to another one
 * @returns {Promise<typeof NO_CHANGES>}
 */
export async function syncSlackSource(ctx, source, { checkpoint = always } = {}) {
  const watch = { ...watchThreads(source.id), checkpoint };
  try {
    const { workspace, channels } = await openOrLock(ctx, source);
    checkpoint();
    const results = [];
    for (const channel of channels) results.push(await syncChannel(ctx, workspace, channel, watch));
    results.push(await dropOtherChannels(ctx, workspace, channels, watch));

    const stats = results.map((r) => r.stats).reduce(add, NO_CHANGES);
    const problems = results.flatMap((r) => r.problems);
    if (problems.length > 0) throw Object.assign(new Error(problems.join(" ")), { stats });
    return stats;
  } finally {
    watch.stop();
  }
}

/** Without a channel list no membership can be confirmed, so nobody keeps access. */
async function openOrLock(ctx, source) {
  try {
    const workspace = await openWorkspace(ctx, source);
    return { workspace, channels: await workspace.client.listChannels() };
  } catch (err) {
    await keepOnlyChannels(ctx, source, []);
    throw err;
  }
}

/** @returns {Promise<{ stats: object, problems: string[] }>} */
export async function syncChannel(ctx, workspace, channel, watch) {
  const members = await tryStep(`Couldn't read who is in #${channel.name}`, async () => {
    const { withoutEmail } = await refreshMembers(ctx, workspace, channel.id);
    return { membersWithoutEmail: withoutEmail };
  });
  const threads = await tryStep(`Couldn't read the messages in #${channel.name}`, () =>
    syncThreads(ctx, workspace, channel, watch),
  );
  const isHidden = members.problems.length > 0;
  const restricted = isHidden ? (await storedThreads(ctx, workspace.source, channel.id)).length : 0;
  return {
    stats: [members.stats, threads.stats, { restricted }].reduce(add, NO_CHANGES),
    problems: [...members.problems, ...threads.problems],
  };
}

/** One unreadable channel must not stop the others; the caller reports it at the end. */
async function tryStep(problem, work) {
  try {
    return { stats: await work(), problems: [] };
  } catch (err) {
    if (err.code === "lease_lost") throw err;
    console.error(`[slack] ${problem}: ${err.message}`);
    // Shown to the admin, so only messages written for people go in.
    const isReadable = err instanceof SlackError || err instanceof HttpError;
    return { stats: NO_CHANGES, problems: [`${problem} (${isReadable ? err.message : "see the server log"}).`] };
  }
}

async function syncThreads(ctx, workspace, channel, watch) {
  const roots = new Map();
  for (const message of await workspace.client.history(channel.id)) {
    const threadTs = message.thread_ts ?? message.ts;
    roots.set(threadTs, message.thread_ts ? null : message);
  }

  let stats = NO_CHANGES;
  const kept = new Set();
  for (const [threadTs, standalone] of roots) {
    watch.checkpoint();
    const { outcome, embedded } = await syncThread(ctx, workspace, channel, threadTs, { standalone, watch });
    stats = add(stats, { [outcome]: 1, embedded });
    kept.add(`${channel.id}:${threadTs}`);
  }
  const gone = (await storedThreads(ctx, workspace.source, channel.id)).filter((id) => !kept.has(id));
  return add(stats, { removed: await dropAll(ctx, workspace.source, gone, watch) });
}

/** Channels that were archived, deleted, or that the bot was removed from. */
async function dropOtherChannels(ctx, { client, source, teamId }, channelsAtStart, watch) {
  // Asked again: reading everything takes minutes, and the bot may have joined a
  // channel meanwhile. If that fails, the first list still says which are gone.
  let channels = channelsAtStart;
  const { problems } = await tryStep("Couldn't read the list of channels again", async () => {
    channels = await client.listChannels();
  });
  const current = new Set(channels.map((c) => c.id));
  await keepOnlyChannels(ctx, source, channels.map((c) => channelPrincipal(teamId, c.id)));
  const gone = (await storedThreads(ctx, source)).filter((id) => !current.has(parseThreadId(id).channelId));
  return { stats: { removed: await dropAll(ctx, source, gone, watch) }, problems };
}

async function dropAll(ctx, source, externalIds, watch) {
  let removed = 0;
  for (const id of externalIds) {
    watch.checkpoint();
    if (await dropThread(ctx, source, id, watch)) removed += 1;
  }
  return removed;
}
