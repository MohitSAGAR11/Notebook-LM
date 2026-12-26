import { principalsForEmail, visibleTo } from "../auth/principals.js";
import { createDirectory, inGroups } from "../connectors/slack/workspace.js";

const PARALLEL_CHECKS = 5; // the database pool's size
const TIME_LIMIT_MS = 25_000;

/**
 * Can everyone in the channel see every document behind the draft? Posting it
 * shows its content to the whole channel, so one person who can't is enough to block.
 * The member list and emails are read from Slack now, not from the last sync.
 * @param {object} ctx
 * @param {{ source: object, channelId: string, documentIds: string[], isComplete?: boolean }} input
 *   isComplete: false when a document behind the draft is unknown
 * @returns {Promise<{ ok: boolean, isChecked: boolean, blockedDocuments: string[], blockedDocumentIds: string[], unknownMembers: number }>}
 *   isChecked is false when it couldn't be worked out, which never counts as ok.
 *   It never says which person: that would reveal someone's access.
 */
export async function checkAudience(ctx, { source, channelId, documentIds, isComplete = true }) {
  // Final whatever Slack says. "Not checked" would let approval try again with the document missing from the list.
  if (!isComplete) return { ok: false, isChecked: true, blockedDocuments: [], blockedDocumentIds: [], unknownMembers: 0 };
  try {
    const people = await inTime(readersOf(ctx, source, channelId));
    const emails = [...new Set(people.map((p) => p.email).filter(Boolean))];
    const unknownMembers = people.filter((p) => !p.email).length;
    const hidden = await documentsHiddenFromSome(ctx, emails, documentIds);
    const { rows } = await ctx.db.query("select id, title from documents where id = any($1::uuid[]) order by title", [hidden]);
    return {
      ok: hidden.length === 0 && unknownMembers === 0,
      isChecked: true,
      blockedDocuments: rows.map((row) => row.title),
      blockedDocumentIds: hidden,
      unknownMembers,
    };
  } catch (err) {
    console.error(`[actions] couldn't check who is in the channel: ${err.message}`);
    return { ok: false, isChecked: false, blockedDocuments: [], blockedDocumentIds: [], unknownMembers: 0 };
  }
}

/** Everyone who would read the reply. This app wrote it, and switched-off accounts can't sign in. */
async function readersOf(ctx, source, channelId) {
  const client = ctx.slackClientFor(source);
  const [self, memberIds] = await Promise.all([client.authTest(), client.listMembers(channelId)]);
  if (memberIds.length === 0) throw new Error("Slack returned an empty member list.");
  const others = memberIds.filter((id) => id !== self.userId);
  const people = [...(await createDirectory(client).people(others)).values()];
  return people.filter((p) => !p.isDeleted);
}

/** Documents that at least one of these people can't see. A deleted one is visible to nobody. */
async function documentsHiddenFromSome(ctx, emails, documentIds) {
  const wanted = [...new Set(documentIds)];
  const hidden = new Set();
  const checkOne = async (email) => {
    const visible = await visibleDocuments(ctx, email, wanted);
    for (const id of wanted) if (!visible.has(id)) hidden.add(id);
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
