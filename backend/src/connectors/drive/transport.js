import { setTimeout as wait } from "node:timers/promises";
import { DriveError, errorFromResponse, unreachable } from "./errors.js";

const API = "https://www.googleapis.com/drive/v3";
const MAX_ATTEMPTS = 5;
const FIRST_DELAY_MS = 1000;
const MAX_DELAY_MS = 30_000;
const JSON_TIMEOUT_MS = 30_000;
const CONTENT_TIMEOUT_MS = 90_000;
const MS_PER_SECOND = 1000;

/**
 * GET requests to the Drive API with timeouts and retries.
 * @param {{ getToken: () => Promise<string>, fetch: typeof globalThis.fetch, sleep?: (ms: number) => Promise<void> }} deps
 */
export function createTransport({ getToken, fetch, sleep = wait }) {
  async function attempt(url, read, timeoutMs) {
    try {
      const headers = { Authorization: `Bearer ${await getToken()}` };
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (response.ok) return { value: await read(response) };
      const retryAfterMs = Number(response.headers.get("retry-after")) * MS_PER_SECOND || 0;
      return { error: await errorFromResponse(response), retryAfterMs };
    } catch (err) {
      if (err instanceof DriveError) return { error: err, retryAfterMs: 0 };
      // Timeouts, dropped connections and cut-off bodies. Logged here because the message is replaced.
      console.warn(`[drive] request failed: ${err.name}: ${err.message}`);
      return { error: unreachable(), retryAfterMs: 0 };
    }
  }

  async function get(path, params, read, timeoutMs) {
    const defined = Object.entries(params).filter(([, value]) => value !== undefined && value !== null);
    const url = `${API}/${path}?${new URLSearchParams(defined)}`;
    for (let tries = 1; ; tries++) {
      const { value, error, retryAfterMs } = await attempt(url, read, timeoutMs);
      if (!error) return value;
      if (!error.isTransient || tries >= MAX_ATTEMPTS) throw error;
      await sleep(delayBefore(tries, retryAfterMs));
    }
  }

  return {
    json: (path, params) => get(path, params, (response) => response.json(), JSON_TIMEOUT_MS),
    /** @returns {Promise<Buffer>} fails with reason "tooLarge" instead of reading past `maxBytes` */
    bytes: (path, params, maxBytes) =>
      get(path, params, (response) => readCapped(response, maxBytes), CONTENT_TIMEOUT_MS),
  };
}

/** Exponential, with jitter so parallel requests don't come back together. */
function delayBefore(tries, retryAfterMs) {
  const backoff = FIRST_DELAY_MS * 2 ** (tries - 1) + Math.random() * FIRST_DELAY_MS;
  return Math.min(Math.max(backoff, retryAfterMs), MAX_DELAY_MS);
}

async function readCapped(response, maxBytes) {
  const parts = [];
  let total = 0;
  // Leaving the loop early cancels the rest of the download.
  for await (const part of response.body ?? []) {
    total += part.length;
    if (total > maxBytes) throw new DriveError("This file is too large to read.", { reason: "tooLarge" });
    parts.push(part);
  }
  return Buffer.concat(parts);
}
