import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { decodeJwt, SignJWT } from "jose";
import { createSessionToken, readSessionToken } from "../../src/auth/session.js";
import { testConfig } from "../helpers/fakes.js";

const HOUR_MS = 3_600_000;
const config = testConfig();
const userId = randomUUID();
const sessionId = randomUUID();
const at = (ms = 0) => ({ config, now: () => new Date(Date.now() + ms) });
const key = (secret = config.sessionSecret) => new TextEncoder().encode(secret);

/** A token that is right in every way except for what `change` does to it. */
const handMade = (change = (jwt) => jwt, { alg = "HS256", secret } = {}) =>
  change(
    new SignJWT({ sid: sessionId })
      .setProtectedHeader({ alg })
      .setSubject(userId)
      .setIssuer("company-brain")
      .setAudience("company-brain-api")
      .setIssuedAt()
      .setExpirationTime("1h"),
  ).sign(key(secret));

const handSigned = (claims) =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer("company-brain")
    .setAudience("company-brain-api")
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(key());

test("a token round-trips to the user id and its session", async () => {
  const token = await createSessionToken(at(), userId);
  assert.deepEqual(await readSessionToken(at(), token), { userId, sessionId: decodeJwt(token).sid });
  assert.deepEqual(await readSessionToken(at(), await handMade()), { userId, sessionId });
});

test("a token holds the user id, a random session id and nothing else about the person", async () => {
  const claims = decodeJwt(await createSessionToken(at(), userId));
  assert.deepEqual(Object.keys(claims).sort(), ["aud", "exp", "iat", "iss", "sid", "sub"]);
  assert.equal(claims.sub, userId);
});

test("every sign-in is its own session, also for the same person", async () => {
  const tokens = await Promise.all([1, 2, 3].map(() => createSessionToken(at(), userId)));
  assert.equal(new Set(tokens.map((token) => decodeJwt(token).sid)).size, 3);
});

test("a token works for 12 hours and no longer", async () => {
  const token = await createSessionToken(at(), userId);
  assert.equal((await readSessionToken(at(11.9 * HOUR_MS), token)).userId, userId);
  assert.equal(await readSessionToken(at(12.1 * HOUR_MS), token), null);
});

test("forged, unsigned, re-scoped and malformed tokens are refused", async () => {
  const [, payload] = (await handMade()).split(".");
  const none = Buffer.from('{"alg":"none"}').toString("base64url");
  const bad = {
    otherSecret: await handMade(undefined, { secret: "another-secret-that-is-also-long-enough" }),
    audience: await handMade((jwt) => jwt.setAudience("other-app")),
    issuer: await handMade((jwt) => jwt.setIssuer("other-app")),
    noExpiry: await new SignJWT({ sub: userId, sid: sessionId })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("company-brain")
      .setAudience("company-brain-api")
      .sign(key()),
    notAUserId: await handMade((jwt) => jwt.setSubject("1 or 1=1")),
    noSession: await handSigned({}),
    notASession: await handSigned({ sid: "everyone" }),
    unsigned: `${none}.${payload}.`,
    garbage: "a.b.c",
    empty: "",
  };
  for (const [name, token] of Object.entries(bad)) {
    assert.equal(await readSessionToken(at(), token), null, name);
  }
});

test("only HS256 is accepted, even with the right secret", async () => {
  const long = testConfig({ SESSION_SECRET: "s".repeat(64) });
  const token = await handMade(undefined, { alg: "HS512", secret: long.sessionSecret });
  assert.equal(await readSessionToken({ ...at(), config: long }, token), null);
});
