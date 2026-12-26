import { z } from "zod";
import { unavailable } from "../lib/errors.js";
import { buildChain, buildRequest } from "./providers.js";
import { createUsage } from "./usage.js";

const DEFAULT_MAX_TOKENS = 1024;
const DEFAULT_TEMPERATURE = 0.1;
// Problems with this provider or key, not with the request. Plus every 5xx.
const NEXT_PROVIDER_STATUSES = new Set([401, 402, 403, 404, 408, 429]);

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
 * @param {{ config: any, db: import("../db/client.js").Queryable, now: () => Date,
 *           fetchImpl?: typeof fetch, timeoutMs?: number }} deps the last two are for tests
 */
export function createLlm({ config, db, now, fetchImpl = globalThis.fetch, timeoutMs }) {
  const chain = buildChain(config);
  const usage = createUsage({ db, now });

  async function tryProvider(entry, request) {
    await usage.countRequest(entry);
    const outcome = await send(entry, request, { fetchImpl, timeoutMs: timeoutMs ?? entry.timeoutMs });
    if (outcome.text === undefined) await usage.countFailure(entry);
    return outcome;
  }

  /**
   * @param {{ messages: { role: string, content: string }[], maxTokens?: number, temperature?: number, purpose?: string }} request
   * @returns {Promise<{ text: string, provider: string, model: string }>}
   */
  async function complete({ messages, maxTokens = DEFAULT_MAX_TOKENS, temperature = DEFAULT_TEMPERATURE, purpose = "unknown" }) {
    for (const entry of chain) {
      if (!(await usage.hasBudget(entry))) {
        console.warn(`[llm] ${entry.name} skipped for ${purpose}: daily limit reached`);
        continue;
      }
      const outcome = await tryProvider(entry, { messages, maxTokens, temperature });
      if (outcome.text !== undefined) return { text: outcome.text, provider: entry.name, model: outcome.model };
      const next = outcome.isFinal ? "stopping" : "trying the next provider";
      console.warn(`[llm] ${entry.name}/${entry.model} failed for ${purpose}: ${outcome.reason}, ${next}`);
      if (outcome.isFinal) break;
    }
    throw unavailable("No language model is available right now. Try again later.", { code: "llm_unavailable" });
  }

  return { isConfigured: () => chain.length > 0, complete };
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
