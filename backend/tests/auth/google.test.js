import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createGoogleVerifier } from "../../src/auth/google.js";
import { testConfig } from "../helpers/fakes.js";
import { CLIENT_ID, googleToken, offlineGoogleClient, strangersKey } from "./googleTokens.js";

const config = testConfig({ GOOGLE_CLIENT_ID: CLIENT_ID });
const verifier = (options) => createGoogleVerifier(config, { client: offlineGoogleClient(options) });
const rejectsWith = (status, promise) => assert.rejects(promise, (err) => err.status === status);
const quietly = async (work) => {
  const warn = mock.method(console, "warn", () => {});
  try {
    await work();
    return warn.mock.calls.map((call) => call.arguments.join(" ")).join("\n");
  } finally {
    warn.mock.restore();
  }
};

test("a valid token gives the verified identity", async () => {
  const identity = await verifier().verifyIdToken(googleToken({ email: "Ada@X.com", hd: "X.com" }));
  assert.deepEqual(identity, {
    sub: "google-sub-1",
    email: "ada@x.com",
    emailVerified: true,
    name: "Ada",
    picture: "https://lh3.googleusercontent.com/a/ada",
    hostedDomain: "x.com",
  });
});

test("the hosted domain comes only from the hd claim, never from the address", async () => {
  const identity = await verifier().verifyIdToken(googleToken({ email: "ada@bigcorp.com" }));
  assert.equal(identity.hostedDomain, null);
});

test("both issuer spellings Google documents are accepted", async () => {
  const identity = await verifier().verifyIdToken(googleToken({ iss: "accounts.google.com" }));
  assert.equal(identity.sub, "google-sub-1");
});

test("tokens for another app, from another issuer, expired or forged are refused", async () => {
  const now = Math.floor(Date.now() / 1000);
  const [header, payload] = googleToken().split(".");
  const bad = {
    audience: googleToken({ aud: "someone-else.apps.googleusercontent.com" }),
    issuer: googleToken({ iss: "https://evil.example" }),
    expired: googleToken({ iat: now - 7200, exp: now - 3600 }),
    forged: googleToken({}, { privateKey: strangersKey() }),
    unknownKey: googleToken({}, { header: { kid: "other" } }),
    unsigned: `${Buffer.from('{"alg":"none","kid":"test-key"}').toString("base64url")}.${payload}.`,
    stripped: `${header}.${payload}.`,
    garbage: "not-a-token",
  };
  await quietly(async () => {
    for (const [name, token] of Object.entries(bad)) {
      await assert.rejects(verifier().verifyIdToken(token), (err) => err.status === 401, name);
    }
  });
});

test("an unverified, missing or half-verified email is refused", async () => {
  for (const claims of [{ email_verified: false }, { email_verified: undefined }, { email_verified: "true" }, { email: undefined }]) {
    await rejectsWith(403, verifier().verifyIdToken(googleToken(claims)));
  }
});

test("an address that only looks like someone else's after lower-casing is refused", async () => {
  // U+212A (Kelvin sign) lower-cases to a plain "k".
  assert.equal("mi\u212Ae@x.com".toLowerCase(), "mike@x.com");
  await rejectsWith(403, verifier().verifyIdToken(googleToken({ email: "mi\u212Ae@x.com" })));
});

test("without a client id sign-in is a clear 503, never an unchecked audience", async () => {
  const unset = createGoogleVerifier(testConfig(), { client: offlineGoogleClient() });
  await assert.rejects(unset.verifyIdToken(googleToken()), (err) => err.status === 503 && /isn't set up/.test(err.message));
});

test("failing to reach Google is a 503, not a rejected sign-in", async () => {
  await quietly(() => rejectsWith(503, verifier({ certsError: new Error("ENOTFOUND") }).verifyIdToken(googleToken())));
});

test("a refused token is never written to the log", async () => {
  const token = googleToken({}, { privateKey: strangersKey() });
  const logged = await quietly(() => rejectsWith(401, verifier().verifyIdToken(token)));
  assert.match(logged, /\[auth\]/);
  assert.ok(!logged.includes(token.split(".")[1]));
  assert.ok(!logged.includes("ada@x.com"));
});
