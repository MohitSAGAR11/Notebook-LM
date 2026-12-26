import { readFileSync } from "node:fs";
import { renderThread } from "../src/connectors/slack/renderThread.js";
import { splitMarkdown } from "../src/ingest/markdown.js";

/**
 * The invented demo company, read from backend/eval/corpus/. Files are parsed
 * by the same code that parses synced ones, so the demo and the evaluation see
 * what real documents would look like.
 */
const CORPUS_DIR = new URL("./corpus/", import.meta.url);
const QUESTIONS_FILE = new URL("./questions.json", import.meta.url);

// "**Name** (2026-10-05 08:42)" on its own line starts a message in a thread file. Times are UTC.
const MESSAGE_HEADER = /^\*\*(.+?)\*\* \((\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})\)$/;
const NOBODY = Object.freeze({ userId: "", botId: null }); // no message in the demo was posted by this app

const readText = (url) => readFileSync(url, "utf8").replace(/\r\n/g, "\n");
const readJson = (url) => JSON.parse(readText(url));

/** The manifest as written, without reading the documents. */
export const loadManifest = () => readJson(new URL("manifest.json", CORPUS_DIR));

/**
 * @returns {{
 *   company: { name: string, domain: string, slackTeam: string },
 *   documents: object[], personas: { key: string, name: string, title: string, email: string, blurb: string, memberships: string[] }[],
 *   staff: { name: string, title: string, email: string, memberships: string[] }[],
 *   channels: { id: string, name: string, members: string[] }[],
 *   conflicts: object[], nearMisses: object[], suggestions: Record<string, { question: string, hint: string }[]>
 * }} each document has `text` (the whole file) and `sections`; threads also have `thread`
 */
export function loadCorpus() {
  const { personas, documents, ...rest } = loadManifest();
  return {
    ...rest,
    personas: Object.entries(personas).map(([key, persona]) => ({ key, ...persona })),
    documents: documents.map((entry) => readDocument(entry, rest)),
  };
}

/** @returns {{ id: string, type: string, question: string, askAs: string, expect: { doc: string, quote: string }[], answer: string, forbiddenFor: string[] }[]} */
export const loadQuestions = () => readJson(QUESTIONS_FILE);

function readDocument(entry, { channels, company }) {
  const text = readText(new URL(entry.file, CORPUS_DIR));
  if (entry.kind !== "thread") return { ...entry, text, sections: splitMarkdown(text) };

  const channel = channels.find(({ id }) => id === entry.channel);
  if (!channel) throw new Error(`${entry.file} is in an unknown channel: ${entry.channel}`);
  const thread = toThread(text, { channel, teamId: company.slackTeam, file: entry.file });
  return { ...entry, text, thread, sections: [{ heading: `#${channel.name}`, page: null, text: thread.text }] };
}

/** The same fields the Slack connector stores for a real thread. */
function toThread(text, { channel, teamId, file }) {
  const messages = parseMessages(text);
  if (messages.length === 0) throw new Error(`${file} has no messages.`);
  const people = new Map(messages.map(({ user }) => [user, { name: user }]));
  const rendered = renderThread({ messages, people, self: NOBODY, channelName: channel.name });
  return {
    teamId,
    channelId: channel.id,
    channelName: channel.name,
    threadTs: messages[0].ts,
    author: rendered.author,
    excerpt: rendered.excerpt,
    messageTs: rendered.messageTs,
    text: rendered.text,
    messages,
  };
}

/** @returns {{ ts: string, user: string, text: string }[]} */
function parseMessages(text) {
  const blocks = [];
  for (const line of text.split("\n")) {
    const header = MESSAGE_HEADER.exec(line);
    if (header) blocks.push({ user: header[1], ts: slackTs(header[2], header[3], blocks.length), lines: [] });
    else blocks.at(-1)?.lines.push(line);
  }
  return blocks.map(({ user, ts, lines }) => ({ ts, user, text: lines.join("\n").trim() }));
}

/** Slack identifies a message by its time in seconds plus six digits that keep it unique. */
const slackTs = (date, time, index) =>
  `${Date.parse(`${date}T${time}:00Z`) / 1000}.${String((index + 1) * 100).padStart(6, "0")}`;
