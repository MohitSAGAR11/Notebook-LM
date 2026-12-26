import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { decodeJwt, SignJWT } from "jose";
import { createSessionToken, readSessionToken } from "../../src/auth/session.js";
import { testConfig } from "../helpers/fakes.js";

const HOUR_MS = 3_600_000;
const config = testConfig();
const userId = randomUUID();
const at = (ms = 0) => ({ config, now: () => new Date(Date.now() + ms) });
const key = (secret = config.sessionSecret) => new TextEncoder().encode(secret);

/** A token that is right in every way except for what `change` does to it. */
const handMade = (change = (jwt) => jwt, { alg = "HS256", secret } = {}) =>
  change(
    new SignJWT({})
      .setProtectedHeader({ alg })
      .setSubject(userId)
      .setIssuer("company-brain")
      .setAudience("company-brain-api")
      .setIssuedAt()
      .setExpirationTime("1h"),
  ).sign(key(secret));

test("a token round-trips to the user id", async () => {
  assert.equal(await readSessionToken(at(), await createSessionToken(at(), userId)), userId);
  assert.equal(await readSessionToken(at(), await handMade()), userId);
});

test("a token holds the user id and nothing else about the person", async () => {
  const claims = decodeJwt(await createSessionToken(at(), userId));
  assert.deepEqual(Object.keys(claims).sort(), ["aud", "exp", "iat", "iss", "sub"]);
  assert.equal(claims.sub, userId);
});

test("a token works for 12 hours and no longer", async () => {
  const token = await createSessionToken(at(), userId);
  assert.equal(await readSessionToken(at(11.9 * HOUR_MS), token), userId);
  assert.equal(await readSessionToken(at(12.1 * HOUR_MS), token), null);
});

test("forged, unsigned, re-scoped and malformed tokens are refused", async () => {
  const [, payload] = (await handMade()).split(".");
  const none = Buffer.from('{"alg":"none"}').toString("base64url");
  const bad = {
    otherSecret: await handMade(undefined, { secret: "another-secret-that-is-also-long-enough" }),
    audience: await handMade((jwt) => jwt.setAudience("other-app")),
    issuer: await handMade((jwt) => jwt.setIssuer("other-app")),
    noExpiry: await new SignJWT({ sub: userId })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("company-brain")
      .setAudience("company-brain-api")
      .sign(key()),
    notAUserId: await handMade((jwt) => jwt.setSubject("1 or 1=1")),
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
