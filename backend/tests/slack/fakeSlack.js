import { createSlackClient } from "../../src/connectors/slack/client.js";

/**
 * An in-memory Slack workspace behind a `fetch`, following the public Web API
 * docs: Bearer tokens, cursor paging, `ok: false` errors, 429 with Retry-After,
 * and a deleted thread parent that stays as a tombstone while it has replies.
 */
export const TOKEN = "xoxb-test-token";
export const TEAM = "T0TEST";
export const BOT_USER = "UBOT";
export const BOT_ID = "BBOT";

const json = (body, { status = 200, headers = {} } = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const fail = (error) => json({ ok: false, error });
const rootOf = (message) => message.thread_ts ?? message.ts;

function page(items, key, params, maxPerPage) {
  const start = Number(params.cursor || 0);
  const size = Math.min(Number(params.limit || 100), maxPerPage);
  const next = start + size < items.length ? String(start + size) : "";
  return json({
    ok: true,
    [key]: items.slice(start, start + size),
    has_more: Boolean(next),
    response_metadata: { next_cursor: next },
  });
}

export function createFakeSlack({ users = {}, channels = {}, maxPerPage = 200 } = {}) {
  const state = { users: { ...users }, channels: { ...channels }, posted: [], calls: [], queue: [], nextTs: 1_900_000_000 };
  state.users[BOT_USER] ??= { real_name: "Brain", is_bot: true };

  const channelOf = (params) => state.channels[params.channel];
  const isInside = (channel) => channel && channel.members.includes(BOT_USER) && !channel.isArchived;
  const withReplyCounts = (channel) =>
    channel.messages.map((message) => {
      const replies = channel.messages.filter((m) => m.thread_ts === message.ts && m.ts !== message.ts);
      return replies.length ? { ...message, thread_ts: message.ts, reply_count: replies.length } : message;
    });

  const methods = {
    "auth.test": () =>
      json({ ok: true, url: "https://brain-test.slack.com/", team: "Brain Test", user: "brain", team_id: TEAM, user_id: BOT_USER, bot_id: BOT_ID }),
    "users.conversations": (params) => {
      const mine = Object.entries(state.channels).filter(([, c]) => isInside(c));
      const rows = mine.map(([id, c]) => ({ id, name: c.name, is_private: Boolean(c.isPrivate), is_archived: false }));
      return page(rows, "channels", params, maxPerPage);
    },
    "conversations.info": (params) => {
      const channel = channelOf(params);
      if (!channel || (channel.isPrivate && !channel.members.includes(BOT_USER))) return fail("channel_not_found");
      const { name, members, isPrivate = false, isArchived = false, isShared = false } = channel;
      const flags = { is_private: isPrivate, is_archived: isArchived, is_ext_shared: isShared, is_member: members.includes(BOT_USER) };
      return json({ ok: true, channel: { id: params.channel, name, ...flags } });
    },
    "conversations.members": (params) => {
      const channel = channelOf(params);
      return isInside(channel) ? page(channel.members, "members", params, maxPerPage) : fail("channel_not_found");
    },
    "users.info": (params) => {
      const user = state.users[params.user];
      if (!user) return fail("user_not_found");
      const { email, ...rest } = user;
      return json({ ok: true, user: { id: params.user, ...rest, profile: { real_name: user.real_name, ...(email && { email }) } } });
    },
    "conversations.history": (params) => {
      const channel = channelOf(params);
      if (!isInside(channel)) return fail("not_in_channel");
      const visible = withReplyCounts(channel).filter((m) => rootOf(m) === m.ts || m.subtype === "thread_broadcast");
      return page([...visible].reverse(), "messages", params, maxPerPage);
    },
    "conversations.replies": (params) => {
      const channel = channelOf(params);
      if (!isInside(channel)) return fail("not_in_channel");
      const thread = withReplyCounts(channel).filter((m) => rootOf(m) === params.ts);
      return thread.length ? page(thread, "messages", params, maxPerPage) : fail("thread_not_found");
    },
    "chat.postMessage": (params) => {
      const channel = channelOf(params);
      if (!isInside(channel)) return fail("not_in_channel");
      const ts = `${(state.nextTs += 1)}.000100`;
      state.posted.push(params);
      channel.messages = [...channel.messages, { type: "message", user: BOT_USER, bot_id: BOT_ID, ts, thread_ts: params.thread_ts, text: params.text }];
      return json({ ok: true, channel: params.channel, ts, message: { text: params.text } });
    },
  };

  const paramsOf = (url, init) =>
    init?.body ? JSON.parse(init.body) : Object.fromEntries(new URL(url).searchParams);

  async function fakeFetch(url, init) {
    const method = new URL(url).pathname.replace("/api/", "");
    const params = paramsOf(url, init);
    state.calls.push({ method, params });
    const planned = state.queue.findIndex((q) => q.method === method);
    if (planned !== -1) {
      const [{ respond }] = state.queue.splice(planned, 1);
      const response = await respond(params);
      if (response) return response;
    }
    if (init?.headers?.authorization !== `Bearer ${TOKEN}`) return fail("invalid_auth");
    return methods[method] ? methods[method](params) : fail("unknown_method");
  }

  return {
    state,
    fetch: fakeFetch,
    /** The next call to `method` gets this answer instead. Return nothing to answer normally. */
    next: (method, respond) => state.queue.push({ method, respond }),
    client: (options = {}) => createSlackClient({ token: TOKEN, fetch: fakeFetch, sleep: async () => {}, ...options }),
    callsTo: (method) => state.calls.filter((c) => c.method === method),
    /** Delete the way Slack does: a parent with replies becomes a tombstone. */
    deleteMessage(channelId, ts) {
      const channel = state.channels[channelId];
      const hasReplies = channel.messages.some((m) => m.thread_ts === ts && m.ts !== ts);
      channel.messages = hasReplies
        ? channel.messages.map((m) =>
            m.ts === ts ? { ts, thread_ts: ts, subtype: "tombstone", user: "USLACKBOT", text: "This message was deleted.", hidden: true } : m,
          )
        : channel.messages.filter((m) => m.ts !== ts);
    },
    editMessage(channelId, ts, text) {
      const channel = state.channels[channelId];
      channel.messages = channel.messages.map((m) => (m.ts === ts ? { ...m, text, edited: { user: m.user, ts } } : m));
    },
    json,
    fail,
  };
}
