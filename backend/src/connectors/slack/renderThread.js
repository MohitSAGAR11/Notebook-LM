/** Turns raw Slack messages into the text of one thread document. */

const TITLE_CHARS = 80;
const EXCERPT_CHARS = 200;
const QUESTION_CHARS = 1000;
const MIN_CHARS = 40; // shorter threads without a question are "thanks" and "lunch!"

/** Messages people wrote. Everything else (joins, topic changes, tombstones) is system noise. */
export const CONTENT_SUBTYPES = new Set([undefined, "file_share", "me_message", "thread_broadcast", "bot_message"]);

const MENTION = /<@([UW][A-Z0-9]+)(?:\|[^<>]*)?>/g; // without "<" in the label, unclosed ones would be read again and again

/** Messages posted by this app: never indexed, so it can't cite its own answers. */
export const isOwnMessage = (message, self) =>
  message.user === self.userId || Boolean(self.botId && message.bot_id === self.botId);

/** Everyone whose name is needed to render these messages. @returns {string[]} */
export function mentionedUserIds(messages) {
  const ids = messages.flatMap((m) => [m.user, ...[...(m.text ?? "").matchAll(MENTION)].map((match) => match[1])]);
  return [...new Set(ids.filter(Boolean))];
}

/**
 * Slack markup as a person would read it.
 * https://docs.slack.dev/messaging/formatting-message-text
 * @param {Map<string, { name: string }>} people
 */
export function plainText(raw, people) {
  return raw
    .replace(/<([^<>]+)>/g, (_, inner) => readToken(inner, people))
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .trim();
}

function readToken(inner, people) {
  const [target, ...rest] = inner.split("|");
  const label = rest.join("|");
  if (/^@[UW]/.test(target)) return `@${people.get(target.slice(1))?.name ?? "someone"}`;
  // Without a label the channel may be private, so its name must not appear here.
  if (target.startsWith("#")) return `#${label || "another channel"}`;
  if (target.startsWith("!subteam")) return label || "@group";
  if (target.startsWith("!")) return label || `@${target.slice(1).split("^")[0]}`;
  if (target.startsWith("mailto:")) return label || target.slice("mailto:".length);
  return label && label !== target ? `${label} (${target})` : target;
}

/**
 * @param {{
 *   messages: { ts: string, user?: string, bot_id?: string, username?: string, subtype?: string, text: string }[],
 *   people: Map<string, { name: string }>,
 *   self: { userId: string, botId: string | null },
 *   channelName: string,
 * }} input
 * @returns {null | { title: string, text: string, excerpt: string, author: string, messageTs: string[],
 *   updatedAt: Date, lines: { text: string, isPerson: boolean }[] }} null when there is nothing worth keeping
 */
export function renderThread({ messages, people, self, channelName }) {
  const lines = messages
    .filter((m) => CONTENT_SUBTYPES.has(m.subtype) && !isOwnMessage(m, self))
    .map((m) => toLine(m, people))
    .filter((line) => line.text);
  if (isChatter(lines)) return null;

  const [first] = lines;
  const opening = oneLine(first.text);
  return {
    title: `#${channelName}: ${shorten(opening, TITLE_CHARS)}`,
    text: lines.map((line) => `${line.name} (${stamp(line.ts)}): ${line.text}`).join("\n\n"),
    excerpt: shorten(opening, EXCERPT_CHARS),
    author: first.name,
    messageTs: lines.map((line) => line.ts),
    updatedAt: toDate(lines.at(-1).ts),
    lines: lines.map(({ text, isPerson }) => ({ text, isPerson })),
  };
}

/**
 * What a reply should answer: the first question a person asked, with the
 * opening message for context ("are they still in time?" means little alone).
 */
export function questionIn({ lines }) {
  const asked = lines.find((line) => line.isPerson && line.text.includes("?"));
  const opening = oneLine(lines[0].text);
  if (!asked || asked === lines[0]) return shorten(opening, QUESTION_CHARS);
  const question = shorten(oneLine(asked.text), QUESTION_CHARS / 2);
  return `${shorten(opening, QUESTION_CHARS - question.length - 1)} ${question}`;
}

function toLine(message, people) {
  const isPerson = Boolean(message.user) && !message.bot_id && message.subtype !== "bot_message";
  const name = people.get(message.user)?.name ?? (isPerson ? "Someone" : message.username || "App");
  // A blank line starts the next message, so one message must not contain any.
  const text = withoutBlankLines(plainText(message.text ?? "", people));
  return { ts: message.ts, name: oneLine(name), text, isPerson };
}

/** One pass over each run of whitespace. A pattern with two line breaks in it takes minutes on a long run of spaces. */
const withoutBlankLines = (text) =>
  text.replace(/\s+/g, (run) => (run.indexOf("\n") === run.lastIndexOf("\n") ? run : "\n"));

function isChatter(lines) {
  const said = lines.filter((line) => line.isPerson).map((line) => line.text).join(" ");
  return !said || (said.length < MIN_CHARS && !said.includes("?"));
}

const oneLine = (text) => text.replace(/\s+/g, " ").trim();
const shorten = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
const toDate = (ts) => new Date(Math.floor(Number(ts)) * 1000);
const stamp = (ts) => `${toDate(ts).toISOString().slice(0, 16).replace("T", " ")} UTC`;
