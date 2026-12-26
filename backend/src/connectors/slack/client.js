import { z } from "zod";
import { normalizeEmail } from "../../auth/principals.js";
import { createTransport, parse, SlackError } from "./transport.js";

export { SlackError };

const Auth = z.looseObject({
  team_id: z.string(),
  team: z.string().optional(),
  user_id: z.string(),
  bot_id: z.string().optional(),
  url: z.string().optional(),
});
const Channel = z.looseObject({
  id: z.string(),
  name: z.string().nullish(),
  is_private: z.boolean().default(false),
  is_archived: z.boolean().default(false),
  is_ext_shared: z.boolean().default(false),
  is_member: z.boolean().optional(), // left out of some replies, where it follows from the call itself
});
const Message = z.looseObject({
  ts: z.string(),
  thread_ts: z.string().optional(),
  user: z.string().optional(),
  bot_id: z.string().optional(),
  username: z.string().optional(),
  subtype: z.string().optional(),
  text: z.string().nullish().transform((text) => text ?? ""),
  reply_count: z.number().optional(),
});
const User = z.looseObject({
  id: z.string(),
  name: z.string().optional(),
  real_name: z.string().nullish(),
  deleted: z.boolean().default(false),
  is_bot: z.boolean().default(false),
  is_email_confirmed: z.boolean().optional(),
  profile: z
    .looseObject({ email: z.string().nullish(), real_name: z.string().nullish(), display_name: z.string().nullish() })
    .default({}),
});

/**
 * The few Slack Web API calls this app needs, over plain `fetch`.
 * `createSlackSimulator` has the same interface.
 * @param {Parameters<typeof createTransport>[0]} options
 */
export function createSlackClient(options) {
  const { request, read, readAll } = createTransport(options);

  return {
    async authTest() {
      const auth = parse("auth.test", Auth, await read("auth.test"));
      return { teamId: auth.team_id, teamName: auth.team ?? auth.team_id, userId: auth.user_id, botId: auth.bot_id ?? null, url: auth.url ?? null };
    },

    /** Open channels the bot has been invited to. */
    async listChannels() {
      const params = { types: "public_channel,private_channel", exclude_archived: true };
      return (await readAll("users.conversations", params, "channels", Channel)).map(toChannel);
    },

    async getChannel(channelId) {
      const reply = await read("conversations.info", { channel: channelId });
      return toChannel(parse("conversations.info", Channel, reply.channel));
    },

    /** @returns {Promise<string[]>} user ids, bots included */
    listMembers: (channelId) => readAll("conversations.members", { channel: channelId }, "members", z.string()),

    async getUser(userId) {
      const reply = await read("users.info", { user: userId });
      return toPerson(parse("users.info", User, reply.user));
    },

    /** Top-level messages, newest first. */
    history: (channelId) => readAll("conversations.history", { channel: channelId }, "messages", Message),

    /** The parent and its replies, oldest first. */
    async replies(channelId, threadTs) {
      const messages = await readAll("conversations.replies", { channel: channelId, ts: threadTs }, "messages", Message);
      return [...new Map(messages.map((m) => [m.ts, m])).values()]; // the parent can come back on every page
    },

    /**
     * Post once. Never retried here: a repeat could be a second message.
     * `mrkdwn: false` shows the text as written, so what was approved is what appears.
     */
    async postMessage({ channelId, threadTs, text }) {
      const options = { mrkdwn: false, link_names: false, reply_broadcast: false, unfurl_links: false, unfurl_media: false };
      const reply = await request("chat.postMessage", { body: { channel: channelId, thread_ts: threadTs, text, ...options } });
      return { ts: typeof reply.ts === "string" ? reply.ts : null };
    },
  };
}

const toChannel = (channel) => ({
  id: channel.id,
  name: channel.name || channel.id,
  isPrivate: channel.is_private,
  isArchived: channel.is_archived,
  isShared: channel.is_ext_shared, // with another company, not between workspaces of the same one
  isMember: channel.is_member !== false,
});

/** An unconfirmed address proves nothing about who someone is, so it counts as no address. */
const toPerson = (user) => ({
  id: user.id,
  name: user.profile.real_name || user.real_name || user.profile.display_name || user.name || user.id,
  email: user.is_email_confirmed === false ? null : normalizeEmail(user.profile.email),
  isBot: user.is_bot,
  isDeleted: user.deleted,
});
