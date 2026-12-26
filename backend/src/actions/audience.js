import { principalsForEmail, visibleTo } from "../auth/principals.js";
import { demoDomain } from "../connectors/slack/simulator.js";
import { createDirectory, inGroups } from "../connectors/slack/workspace.js";
import { isThreadIn } from "./threads.js";

const PARALLEL_CHECKS = 5; // the database pool's size
const TIME_LIMIT_MS = 25_000;

/**
 * May everyone who can read the channel see every document behind the draft?
 * Posting it shows its content to all of them, so one who can't is enough to block.
 *
 * - Private channel: every member must be able to see every document.
 * - Public channel: anyone in the workspace can open it, so each document must
 *   also be open to the whole company or be a thread of that same channel.
 * - Shared with another company: treated as public, because it may be public on
 *   their side, and "the whole company" doesn't include them.
 *   https://docs.slack.dev/apis/slack-connect/
 *
 * Privacy, members and emails are read from Slack now, not from the last sync.
 * @param {object} ctx
 * @param {{ source: object, channelId: string, documentIds: string[], isComplete?: boolean }} input
 *   isComplete: false when a document behind the draft is unknown
 * @returns {Promise<{ ok: boolean, isChecked: boolean, reason: null | "members" | "public_channel",
 *   blockedDocuments: string[], blockedDocumentIds: string[], unknownMembers: number }>}
 *   isChecked is false when it couldn't be worked out, which never counts as ok.
 *   It never says which person: that would reveal someone's access.
 */
export async function checkAudience(ctx, { source, channelId, documentIds, isComplete = true }) {
  // Final whatever Slack says. "Not checked" would let approval try again with the document missing from the list.
  if (!isComplete) return { ...REFUSED, isChecked: true };
  try {
    return await inTime(checkReaders(ctx, { source, channelId, documentIds: [...new Set(documentIds)] }));
  } catch (err) {
    console.error(`[actions] couldn't check who can read the channel: ${err.message}`);
    return { ...REFUSED, isChecked: false };
  }
}

const REFUSED = Object.freeze({ ok: false, reason: null, blockedDocuments: [], blockedDocumentIds: [], unknownMembers: 0 });

async function checkReaders(ctx, { source, channelId, documentIds }) {
  const client = ctx.slackClientFor(source);
  const { isPrivate, isShared } = await client.getChannel(channelId);
  if (isPrivate !== true || isShared) {
    const domains = isShared ? [] : companyDomains(ctx, source);
    const restricted = await documentsNotForEveryone(ctx, { source, channelId, documentIds, domains });
    if (restricted.length > 0) return blocked(ctx, "public_channel", restricted);
  }

  // Also for a public channel: a guest from outside the company can be a member of one.
  const people = await readersOf(client, channelId);
  const emails = [...new Set(people.map((p) => p.email).filter(Boolean))];
  const unknownMembers = people.filter((p) => !p.email).length;
  const hidden = await documentsHiddenFromSome(ctx, emails, documentIds);
  if (hidden.length > 0 || unknownMembers > 0) return blocked(ctx, "members", hidden, unknownMembers);
  return { ...REFUSED, ok: true, isChecked: true };
}

async function blocked(ctx, reason, documentIds, unknownMembers = 0) {
  const { rows } = await ctx.db.query("select title from documents where id = any($1::uuid[]) order by title", [documentIds]);
  return {
    ok: false,
    isChecked: true,
    reason,
    blockedDocuments: rows.map((row) => row.title),
    blockedDocumentIds: documentIds,
    unknownMembers,
  };
}

/** Documents that are neither open to all nor already shown by the channel. A deleted one counts. */
async function documentsNotForEveryone(ctx, { source, channelId, documentIds, domains }) {
  const everyone = ["anyone", ...domains.map((domain) => `domain:${domain}`)];
  const { rows } = await ctx.db.query(
    `select d.id from documents d
     where d.id = any($2::uuid[]) and (${visibleTo("d", "$1")} or (d.source_id = $3 and ${isThreadIn("d", "$4")}))`,
    [everyone, documentIds, source.id, channelId],
  );
  const open = new Set(rows.map((row) => row.id));
  return documentIds.filter((id) => !open.has(id));
}

/** Only a domain the owner vouches for. That some members hold one says nothing about the rest of the workspace. */
const companyDomains = (ctx, source) => (source.connector === "demo" ? [demoDomain()] : ctx.config.companyDomains);

/** Everyone in the channel. This app wrote the reply, and switched-off accounts can't sign in. */
async function readersOf(client, channelId) {
  const [self, memberIds] = await Promise.all([client.authTest(), client.listMembers(channelId)]);
  if (memberIds.length === 0) throw new Error("Slack returned an empty member list.");
  const others = memberIds.filter((id) => id !== self.userId);
  const people = [...(await createDirectory(client).people(others)).values()];
  return people.filter((p) => !p.isDeleted);
}

/** Documents that at least one of these people can't see. A deleted one is visible to nobody. */
async function documentsHiddenFromSome(ctx, emails, documentIds) {
  const hidden = new Set();
  const checkOne = async (email) => {
    const visible = await visibleDocuments(ctx, email, documentIds);
    for (const id of documentIds) if (!visible.has(id)) hidden.add(id);
  };
  for (const group of inGroups(emails, PARALLEL_CHECKS)) await Promise.all(group.map(checkOne));
  return [...hidden];
}

async function visibleDocuments(ctx, email, documentIds) {
  const principals = await principalsForEmail(ctx, email);
  if (principals.length === 0) return new Set();
  const { rows } = await ctx.db.query(
    `select d.id from documents d where d.id = any($2::uuid[]) and ${visibleTo("d", "$1")}`,
    [principals, documentIds],
  );
  return new Set(rows.map((row) => row.id));
}

/** Someone is waiting on this. Slack's rate limits could otherwise hold it for minutes. */
async function inTime(work) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Slack took too long to answer.")), TIME_LIMIT_MS);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}
