import { createHmac, timingSafeEqual } from "node:crypto";

const VERSION = "v0";
const MAX_AGE_SECONDS = 5 * 60; // Slack's advice; older requests may be replays

/**
 * Check that a request really came from Slack.
 * https://docs.slack.dev/authentication/verifying-requests-from-slack
 * @param {{ signingSecret?: string, timestamp?: string, rawBody?: Buffer, signature?: string, now?: Date }} request
 *   `rawBody` must be the untouched bytes: re-serialised JSON gives another signature
 * @returns {boolean} false for anything missing or malformed, never throws
 */
export function verifySlackSignature({ signingSecret, timestamp, rawBody, signature, now = new Date() }) {
  if (!signingSecret || !signature || !Buffer.isBuffer(rawBody)) return false;
  if (!/^\d+$/.test(timestamp ?? "")) return false;
  const ageSeconds = Math.abs(Math.floor(now.getTime() / 1000) - Number(timestamp));
  if (ageSeconds > MAX_AGE_SECONDS) return false;

  const digest = createHmac("sha256", signingSecret).update(`${VERSION}:${timestamp}:`).update(rawBody).digest("hex");
  const expected = Buffer.from(`${VERSION}=${digest}`);
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}
