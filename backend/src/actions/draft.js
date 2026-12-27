/** The text of a reply: how a draft is made and how it is made safe to post. */

/** Slack may split a message above this many characters, and a reply must be one message. */
export const MAX_REPLY_CHARS = 4000;
const QUOTE_CHARS = 600;

/** The answer as plain text, followed by the documents it cites. */
export function draftFromAnswer({ answer, citations }) {
  const sources = citations.map((c) => `[${c.n}] ${c.title}${c.url ? ` ${c.url}` : ""}`);
  return withSources(withoutMarkdown(answer), sources);
}

/** No model was available: quote the closest passage and let the person rewrite it. */
export function draftFromPassage(citation) {
  const quote = citation.text.replace(/\s+/g, " ").trim();
  const shown = quote.length > QUOTE_CHARS ? `${quote.slice(0, QUOTE_CHARS - 1).trimEnd()}…` : quote;
  return `From “${citation.title}”:\n\n${withoutMarkdown(shown)}${citation.url ? `\n\n${citation.url}` : ""}`;
}

/** Long source lists give way before the answer does. */
function withSources(text, sources) {
  const full = `${text}\n\nSources:\n${sources.join("\n")}`;
  return full.length <= MAX_REPLY_CHARS ? full : text.slice(0, MAX_REPLY_CHARS);
}

/** Replies are posted as plain text, so markdown symbols would show up as they are. */
const withoutMarkdown = (text) =>
  text
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/^#{1,6}[ \t]+/gm, "")
    .replace(/`([^`\n]+)`/g, "$1")
    .trim();

/**
 * Turn Slack's control characters into text. `<!channel>`, `<!here>` and
 * `<@U1>` then show up as typed instead of pinging anyone.
 * https://docs.slack.dev/messaging/formatting-message-text#escaping
 */
export const escapeForSlack = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
