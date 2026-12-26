import { z } from "zod";
import { HttpError } from "../lib/errors.js";
import { buildChain, buildRequest } from "./providers.js";
import { createUsage } from "./usage.js";

const DEFAULT_MAX_TOKENS = 1024;
const DEFAULT_TEMPERATURE = 0.1;
// Problems with this provider or key, not with the request. Plus every 5xx.
const NEXT_PROVIDER_STATUSES = new Set([401, 402, 403, 404, 408, 429]);

/** Error code when a visitor is refused so that the company's own people still get answers. */
export const VISITOR_SHARE_USED = "llm_visitor_share_used";

const SKIPPED = {
  limit_reached: "daily limit reached",
  visitor_share_used: "the visitors' share of the daily limit is used up",
  not_counted: "visitor use could not be counted",
};

const STATUS_HINTS = { 400: "request rejected", 401: "key rejected", 402: "out of credit", 403: "key rejected", 413: "request too large" };

const ReplySchema = z.object({
  model: z.string().optional().catch(undefined),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        error: z.unknown().optional(), // OpenRouter reports failures while generating inside a 200
        message: z.object({ content: z.string().nullish() }),
      }),
    )
    .min(1),
});

/**
 * One entry point for language models: tries each configured provider in turn.
 *
 * Logs name the provider, model, status and purpose only. Prompts hold company
 * documents, and provider or network error text can echo prompts and keys.
 *
 * @param {{ config: any, db: import("../db/client.js").Db, now: () => Date,
 *           fetchImpl?: typeof fetch, timeoutMs?: number }} deps the last two are for tests
 */
export function createLlm({ config, db, now, fetchImpl = globalThis.fetch, timeoutMs }) {
  const chain = buildChain(config);
  const usage = createUsage({ db, now, visitorSharePercent: config.llm.visitorSharePercent });

  async function tryProvider(entry, request, isVisitor) {
    const outcome = await send(entry, request, { fetchImpl, timeoutMs: timeoutMs ?? entry.timeoutMs });
    if (outcome.text === undefined) await usage.countFailure(entry, { isVisitor });
    return outcome;
  }

  /**
   * @param {{ messages: { role: string, content: string }[], maxTokens?: number, temperature?: number,
   *           purpose?: string, isVisitor?: boolean }} request
   *   isVisitor: see auth/principals.js; it counts against the visitors' share of the daily limits
   * @returns {Promise<{ text: string, provider: string, model: string }>} or throws NoReplyError
   */
  async function complete({ messages, maxTokens = DEFAULT_MAX_TOKENS, temperature = DEFAULT_TEMPERATURE, purpose = "unknown", isVisitor = false }) {
    let requestsSent = 0;
    let isVisitorShareUsed = false;
    for (const entry of chain) {
      const place = await usage.reserve(entry, { isVisitor });
      if (place !== "ok") {
        isVisitorShareUsed ||= place === "visitor_share_used";
        console.warn(`[llm] ${entry.name} skipped for ${purpose}: ${SKIPPED[place]}`);
        continue;
      }
      requestsSent += 1;
      const outcome = await tryProvider(entry, { messages, maxTokens, temperature }, isVisitor);
      if (outcome.text !== undefined) return { text: outcome.text, provider: entry.name, model: outcome.model };
      const next = outcome.isFinal ? "stopping" : "trying the next provider";
      console.warn(`[llm] ${entry.name}/${entry.model} failed for ${purpose}: ${outcome.reason}, ${next}`);
      if (outcome.isFinal) break;
    }
    throw new NoReplyError({ isVisitorShareUsed, requestsSent });
  }

  return { isConfigured: () => chain.length > 0, complete };
}

/** No provider answered. `requestsSent` is 0 when every one was skipped, so the call cost nothing. */
class NoReplyError extends HttpError {
  constructor({ isVisitorShareUsed, requestsSent }) {
    const [message, code] = isVisitorShareUsed
      ? ["Today's free answers for visitors are used up. Try again tomorrow.", VISITOR_SHARE_USED]
      : ["No language model is available right now. Try again later.", "llm_unavailable"];
    super(503, message, { code });
    this.requestsSent = requestsSent;
  }
}

/** One request. Never throws: resolves to { text, model } or { reason, isFinal }. */
async function send(entry, request, { fetchImpl, timeoutMs }) {
  try {
    const response = await fetchImpl(entry.url, {
      ...buildRequest(entry, request),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      response.body?.cancel().catch(() => {}); // frees the connection; the body is never logged
      return failedStatus(response.status);
    }
    return readReply(await response.json(), entry);
  } catch (err) {
    // Only the error's type: a message such as "invalid header value" repeats the key.
    const cause = typeof err.cause?.code === "string" ? ` (${err.cause.code})` : "";
    return { reason: `${err.name}${cause}`, isFinal: false };
  }
}

function failedStatus(status) {
  const hint = STATUS_HINTS[status];
  return {
    reason: `HTTP ${status}${hint ? ` ${hint}` : ""}`,
    isFinal: status < 500 && !NEXT_PROVIDER_STATUSES.has(status),
  };
}

function readReply(body, entry) {
  const parsed = ReplySchema.safeParse(body);
  if (!parsed.success) return { reason: "unreadable reply", isFinal: false };
  const [choice] = parsed.data.choices;
  if (choice.error) return { reason: "error while generating", isFinal: false };

  const text = withoutThinking(choice.message.content ?? "");
  if (!text) return { reason: "empty reply", isFinal: false };
  if (choice.finish_reason === "length") console.warn(`[llm] ${entry.name}/${entry.model} reply was cut off at the token limit`);
  return { text, model: parsed.data.model ?? entry.model };
}

/** Some open models write their reasoning into the reply itself. */
const withoutThinking = (text) => text.replace(/^\s*<think>[\s\S]*?(<\/think>|$)/i, "").trim();
