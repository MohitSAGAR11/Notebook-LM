import { randomUUID } from "node:crypto";
import { errors, jwtVerify, SignJWT } from "jose";
import { z } from "zod";

const ALGORITHM = "HS256";
const ISSUER = "company-brain";
const AUDIENCE = "company-brain-api";
export const SESSION_HOURS = 12;
const SECONDS_PER_HOUR = 3600;

const Claims = z.object({ sub: z.uuid(), sid: z.uuid() });
const keyFor = (config) => new TextEncoder().encode(config.sessionSecret);

/**
 * A token names the user and this one sign-in, nothing else. What they may see
 * is looked up on every request, so there is nothing in here to go stale. The
 * random session id only tells apart visitors who share a demo account.
 * @param {{ config: any, now: () => Date }} ctx
 * @param {string} userId
 * @param {{ hours?: number }} [options]
 */
export function createSessionToken({ config, now }, userId, { hours = SESSION_HOURS } = {}) {
  const issuedAt = Math.floor(now().getTime() / 1000);
  return new SignJWT({ sid: randomUUID() })
    .setProtectedHeader({ alg: ALGORITHM })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + hours * SECONDS_PER_HOUR)
    .sign(keyFor(config));
}

/** @returns {Promise<{ userId: string, sessionId: string } | null>} null when the token is no good */
export async function readSessionToken({ config, now }, token) {
  try {
    const { payload } = await jwtVerify(token, keyFor(config), {
      algorithms: [ALGORITHM],
      issuer: ISSUER,
      audience: AUDIENCE,
      requiredClaims: ["sub", "sid", "exp"],
      currentDate: now(),
    });
    const claims = Claims.safeParse(payload);
    return claims.success ? { userId: claims.data.sub, sessionId: claims.data.sid } : null;
  } catch (err) {
    if (err instanceof errors.JOSEError) return null;
    throw err;
  }
}
