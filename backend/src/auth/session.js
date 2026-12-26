import { errors, jwtVerify, SignJWT } from "jose";
import { z } from "zod";

const ALGORITHM = "HS256";
const ISSUER = "company-brain";
const AUDIENCE = "company-brain-api";
export const SESSION_HOURS = 12;
const SECONDS_PER_HOUR = 3600;

const UserId = z.uuid();
const keyFor = (config) => new TextEncoder().encode(config.sessionSecret);

/**
 * A token names the user and nothing else. What they may see is looked up on
 * every request, so there is nothing in here to go stale.
 * @param {{ config: any, now: () => Date }} ctx
 * @param {string} userId
 */
export function createSessionToken({ config, now }, userId) {
  const issuedAt = Math.floor(now().getTime() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: ALGORITHM })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + SESSION_HOURS * SECONDS_PER_HOUR)
    .sign(keyFor(config));
}

/** @returns {Promise<string | null>} the user id, or null when the token is no good */
export async function readSessionToken({ config, now }, token) {
  try {
    const { payload } = await jwtVerify(token, keyFor(config), {
      algorithms: [ALGORITHM],
      issuer: ISSUER,
      audience: AUDIENCE,
      requiredClaims: ["sub", "exp"],
      currentDate: now(),
    });
    return UserId.safeParse(payload.sub).data ?? null;
  } catch (err) {
    if (err instanceof errors.JOSEError) return null;
    throw err;
  }
}
