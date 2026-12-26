import { HttpError } from "../../lib/errors.js";
import { SlackError } from "./client.js";

/** Slack answers this when the bot can no longer read a channel. */
export const CHANNEL_GONE_CODES = new Set(["channel_not_found", "not_in_channel", "is_archived", "no_permission"]);
const UNKNOWN_USER_CODES = new Set(["user_not_found", "user_not_visible", "users_not_found"]);

export const channelPrincipal = (teamId, channelId) => `slack-channel:${teamId}/${channelId}`;
export const threadExternalId = (channelId, threadTs) => `${channelId}:${threadTs}`;

/** @returns {{ channelId: string, threadTs: string }} */
export function parseThreadId(externalId) {
  const split = externalId.indexOf(":");
  return { channelId: externalId.slice(0, split), threadTs: externalId.slice(split + 1) };
}

/**
 * Everything one sync or one event needs to talk about a source.
 * @returns {Promise<{ source: any, client: any, self: any, teamId: string, directory: ReturnType<typeof createDirectory> }>}
 */
export async function openWorkspace(ctx, source) {
  const client = ctx.slackClientFor(source);
  const self = await client.authTest();
  const expected = source.config?.teamId;
  if (expected && expected !== self.teamId) {
    throw new HttpError(409, "The Slack token belongs to a different workspace than this source.", { code: "wrong_workspace" });
  }
  return { source, client, self, teamId: self.teamId, directory: createDirectory(client) };
}

/** Looks people up once per operation. Never kept longer: emails and names change. */
export function createDirectory(client) {
  const known = new Map();

  const lookUp = async (userId) => {
    try {
      return await client.getUser(userId);
    } catch (err) {
      if (!(err instanceof SlackError) || !UNKNOWN_USER_CODES.has(err.code)) throw err;
      return { id: userId, name: "Someone", email: null, isBot: false, isDeleted: false };
    }
  };
  const person = (userId) => {
    if (!known.has(userId)) known.set(userId, lookUp(userId));
    return known.get(userId);
  };

  return {
    /** @param {string[]} userIds @returns {Promise<Map<string, { id: string, name: string, email: string | null, isBot: boolean, isDeleted: boolean }>>} */
    async people(userIds) {
      const found = new Map();
      for (const group of inGroups([...new Set(userIds)], PARALLEL_LOOKUPS)) {
        const people = await Promise.all(group.map(person));
        people.forEach((p, i) => found.set(group[i], p));
      }
      return found;
    },
  };
}

const PARALLEL_LOOKUPS = 5;

export function inGroups(items, size) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}
