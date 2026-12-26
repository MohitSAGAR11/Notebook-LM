import { loadCorpus } from "../../../eval/loadCorpus.js";
import { normalizeEmail } from "../../auth/principals.js";
import { SlackError } from "./client.js";

const BOT = Object.freeze({ userId: "demo-bot", botId: null });

/** Where the demo company talks about pay, suppliers and money. The rest are public, as in most workspaces. */
const PRIVATE_CHANNELS = new Set(["C0PEOPLE", "C0PURCHASING", "C0FINCLOSE", "C0LEADERSHIP"]);

let demoCorpus;
const readDemo = () => (demoCorpus ??= loadCorpus());

/** The demo's counterpart of COMPANY_DOMAINS: everyone in its Slack has an address there. */
export const demoDomain = () => readDemo().company.domain;

/**
 * The demo company's Slack: same interface as `createSlackClient`, no network.
 * A user's id is their email address. Posting only takes a note of the message.
 * @param {object} _ctx
 * @param {object} _source the demo source
 * @param {{ corpus?: ReturnType<typeof loadCorpus> }} [options] replaced in tests
 */
export function createSlackSimulator(_ctx, _source, { corpus = readDemo() } = {}) {
  const { company, channels, personas, staff } = corpus;
  const people = [...personas, ...staff];
  const idByName = new Map(people.map((person) => [person.name, person.email]));
  const recorded = [];

  const threads = corpus.documents
    .filter((doc) => doc.kind === "thread")
    .map(({ thread }) => ({ channelId: thread.channelId, threadTs: thread.threadTs, messages: toMessages(thread, idByName) }));
  const channelFor = (method, channelId) => {
    const channel = channels.find((c) => c.id === channelId);
    if (!channel) throw new SlackError(method, "channel_not_found");
    return channel;
  };

  return {
    recorded,
    authTest: async () => ({ teamId: company.slackTeam, teamName: company.name, ...BOT, url: null }),
    listChannels: async () => channels.map(toChannel),
    getChannel: async (channelId) => toChannel(channelFor("conversations.info", channelId)),
    listMembers: async (channelId) => [...channelFor("conversations.members", channelId).members],

    async getUser(userId) {
      const person = people.find((p) => p.email === userId);
      if (!person) throw new SlackError("users.info", "user_not_found");
      return { id: userId, name: person.name, email: normalizeEmail(person.email), isBot: false, isDeleted: false };
    },

    async history(channelId) {
      channelFor("conversations.history", channelId);
      return threads.filter((t) => t.channelId === channelId).map((t) => t.messages[0]).reverse();
    },

    async replies(channelId, threadTs) {
      channelFor("conversations.replies", channelId);
      const thread = threads.find((t) => t.channelId === channelId && t.threadTs === threadTs);
      if (!thread) throw new SlackError("conversations.replies", "thread_not_found");
      return thread.messages.map((message) => ({ ...message }));
    },

    async postMessage({ channelId, threadTs, text }) {
      channelFor("chat.postMessage", channelId);
      recorded.push({ channelId, threadTs, text });
      return { ts: `simulated-${recorded.length}` };
    },
  };
}

function toMessages({ messages, threadTs }, idByName) {
  return messages.map(({ ts, user, text }) => ({ ts, thread_ts: threadTs, user: idByName.get(user) ?? user, text }));
}

const toChannel = ({ id, name }) => ({ id, name, isPrivate: PRIVATE_CHANNELS.has(id), isArchived: false, isShared: false, isMember: true });
