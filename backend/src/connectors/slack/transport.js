import { z } from "zod";

const API_URL = "https://slack.com/api/";
const PAGE_SIZE = 200; // Slack recommends no more, whatever the method's maximum
const MAX_PAGES = 1000;
const MAX_READ_ATTEMPTS = 4;
const BACKOFF_MS = 1000;
const MAX_RETRY_AFTER_SECONDS = 120;
const TIMEOUT_MS = 15_000;
/** Slack documents that "some aspect of the operation" may have succeeded before these. */
const UNCERTAIN_CODES = new Set(["internal_error", "fatal_error", "service_unavailable"]);

/** A failed call. Holds the method and Slack's code only, never the token or any message text. */
export class SlackError extends Error {
  /**
   * @param {string} method
   * @param {string} code
   * @param {{ isOutcomeUnknown?: boolean, retryAfterSeconds?: number }} [options]
   *   isOutcomeUnknown: Slack may have done it anyway, so a write must not be repeated
   */
  constructor(method, code, { isOutcomeUnknown = false, retryAfterSeconds } = {}) {
    super(`Slack ${method}: ${code}`);
    this.name = "SlackError";
    this.code = code;
    this.isOutcomeUnknown = isOutcomeUnknown;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const Envelope = z.looseObject({
  ok: z.boolean(),
  error: z.string().optional(),
  has_more: z.boolean().optional(),
  response_metadata: z.looseObject({ next_cursor: z.string().optional() }).optional(),
});
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Requests to Slack's Web API: Bearer token, time limit, `Retry-After`, paging.
 * @param {{ token: string, fetch?: typeof globalThis.fetch, sleep?: (ms: number) => Promise<void>, timeoutMs?: number }} options
 */
export function createTransport({ token, fetch = globalThis.fetch, sleep = pause, timeoutMs = TIMEOUT_MS }) {
  if (!token) throw new Error("A Slack bot token is required.");

  async function request(method, { params, body }) {
    const query = params ? `?${new URLSearchParams(params)}` : "";
    const authorization = `Bearer ${token}`;
    const init = body
      ? { method: "POST", headers: { authorization, "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(body) }
      : { headers: { authorization } };
    try {
      const response = await fetch(`${API_URL}${method}${query}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      return checkReply(method, response, await response.text());
    } catch (err) {
      if (err instanceof SlackError) throw err;
      throw new SlackError(method, err.name === "TimeoutError" ? "timeout" : "network_error", { isOutcomeUnknown: true });
    }
  }

  async function read(method, params = {}) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await request(method, { params });
      } catch (err) {
        const waitMs = retryDelay(err, attempt);
        if (waitMs === null) throw err;
        await sleep(waitMs);
      }
    }
  }

  /** Every page, or an error: a partial member list or history must never pass for the whole one. */
  async function readAll(method, params, key, schema) {
    const items = [];
    let cursor = "";
    for (let pages = 0; pages < MAX_PAGES; pages += 1) {
      const reply = await read(method, { ...params, limit: PAGE_SIZE, ...(cursor && { cursor }) });
      items.push(...parse(method, z.array(schema), reply[key]));
      const next = reply.response_metadata?.next_cursor ?? "";
      if (!next && reply.has_more) break;
      if (!next) return items;
      cursor = next;
    }
    throw new SlackError(method, "incomplete_page");
  }

  return { request, read, readAll };
}

function checkReply(method, response, text) {
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after"));
    throw new SlackError(method, "ratelimited", { retryAfterSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 1 });
  }
  if (!response.ok) throw new SlackError(method, `http_${response.status}`, { isOutcomeUnknown: response.status >= 500 });
  const reply = Envelope.safeParse(parseJson(text));
  if (!reply.success) throw new SlackError(method, "unreadable_reply", { isOutcomeUnknown: true });
  if (reply.data.ok) return reply.data;
  const code = reply.data.error ?? "unknown_error";
  throw new SlackError(method, code, { isOutcomeUnknown: UNCERTAIN_CODES.has(code) });
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null; // the caller reports it as an unreadable reply
  }
}

/** Check a part of a reply. */
export function parse(method, schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw new SlackError(method, "unexpected_shape");
  return result.data;
}

/** @returns {number | null} null when trying again won't help */
function retryDelay(err, attempt) {
  if (attempt >= MAX_READ_ATTEMPTS) return null;
  if (err.retryAfterSeconds) return err.retryAfterSeconds > MAX_RETRY_AFTER_SECONDS ? null : err.retryAfterSeconds * 1000;
  if (err.code === "ratelimited" || err.isOutcomeUnknown) return BACKOFF_MS * 2 ** (attempt - 1);
  return null;
}
