import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { SignJWT } from "jose";
import { createDb } from "../../src/db/client.js";
import { unauthorized } from "../../src/lib/errors.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testConfig, testCtx } from "../helpers/fakes.js";
import { addUser } from "../helpers/seed.js";
import { startApp } from "./app.js";

const ALLOWED = "https://app.example";
const HOUR_MS = 3_600_000;

/** Stands in for Google: the credential is "good:<sub>:<email>". */
const fakeGoogle = {
  verifyIdToken: async (credential) => {
    const [verdict, sub, email] = credential.split(":");
    if (verdict !== "good") throw unauthorized("Google sign-in didn't work. Try signing in again.");
    return { sub, email, emailVerified: true, name: "Ada", picture: null, hostedDomain: null };
  },
};

let db;
let app;
const open = async (env = {}, overrides = {}) => {
  const ctx = testCtx({ db, google: fakeGoogle, config: testConfig({ ALLOWED_ORIGINS: ALLOWED, ...env }), ...overrides });
  const started = await startApp(ctx);
  opened.push(started);
  return started;
};
const opened = [];

before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(async () => {
  await resetDb(db);
  app = await open();
});
afterEach(() => Promise.all(opened.splice(0).map((each) => each.close())));

const signIn = (credential = "good:sub-ada:ada@x.com") =>
  app.call("/auth/google", { method: "POST", json: { credential } });

test("config is public, needs no database and gives away no secret", async () => {
  const noDb = await open(
    { GOOGLE_CLIENT_ID: "client-id", GROQ_API_KEY: "groq-secret", SLACK_BOT_TOKEN: "xoxb-secret" },
    { db: await createDb({ isProduction: true }) },
  );
  const { status, body } = await noDb.call("/config");
  assert.equal(status, 200);
  assert.deepEqual(body, {
    demoMode: true,
    googleClientId: "client-id",
    googlePicker: null,
    guest: { hours: 24, maxFiles: 3, maxPages: 750 },
    llmConfigured: true,
    upload: { maxBytes: 2000 * 1024 * 1024, extensions: [".pdf", ".md", ".txt"], maxPages: 5000, maxCharacters: 20_000_000 },
  });
});

test("the Google Drive button needs a browser key and a client ID that names its project", async () => {
  const pickerFor = async (env) => (await (await open(env)).call("/config")).body.googlePicker;
  const clientId = "123456-abc.apps.googleusercontent.com";
  assert.deepEqual(await pickerFor({ GOOGLE_CLIENT_ID: clientId, GOOGLE_PICKER_API_KEY: "browser-key" }), {
    apiKey: "browser-key",
    appId: "123456",
  });
  for (const env of [
    { GOOGLE_CLIENT_ID: clientId },
    { GOOGLE_PICKER_API_KEY: "browser-key" },
    { GOOGLE_CLIENT_ID: "odd", GOOGLE_PICKER_API_KEY: "browser-key" },
  ]) {
    assert.equal(await pickerFor(env), null);
  }
});

test("Google sign-in returns a token that works", async () => {
  const { status, body } = await signIn();
  assert.equal(status, 200);
  assert.equal(body.user.email, "ada@x.com");
  const me = await app.call("/me", { token: body.token });
  assert.deepEqual(me.body, { user: body.user });
  assert.equal(me.headers.get("cache-control"), "no-store");
});

test("a refused credential, an empty body and a taken address don't sign anyone in", async () => {
  await signIn();
  assert.equal((await signIn("bad:x:y@x.com")).status, 401);
  assert.equal((await app.call("/auth/google", { method: "POST", json: {} })).status, 400);
  assert.equal((await app.call("/auth/google", { method: "POST" })).status, 400);
  const taken = await signIn("good:sub-other:ada@x.com");
  assert.deepEqual([taken.status, taken.body.code, taken.body.token], [409, "email_taken", undefined]);
});

test("personas sign in without a password, and only personas do", async () => {
  await addUser(db, { email: "ivy@demo.example", name: "Ivy", personaKey: "intern", personaTitle: "Intern" });
  await addUser(db, { email: "real@x.com" });
  const { body: list } = await app.call("/auth/personas");
  assert.deepEqual(list.personas, [
    { key: "intern", name: "Ivy", title: "Intern", email: "ivy@demo.example", blurb: null },
  ]);

  const demo = (persona) => app.call("/auth/demo", { method: "POST", json: { persona } });
  const { body } = await demo("intern");
  assert.equal(body.user.isDemo, true);
  assert.equal((await app.call("/me", { token: body.token })).body.user.personaKey, "intern");
  for (const persona of ["real@x.com", "INTERN", "nobody"]) assert.equal((await demo(persona)).status, 404);
  assert.equal((await demo({ $ne: null })).status, 400);
});

test("switching the demo off ends persona sessions at once", async () => {
  const ivy = await addUser(db, { email: "ivy@demo.example", personaKey: "intern" });
  const real = await addUser(db, { email: "real@x.com" });
  const [token, realToken] = [await app.tokenFor(ivy), await app.tokenFor(real)];
  assert.equal((await app.call("/me", { token })).status, 200);

  const off = await open({ DEMO_MODE: "false" });
  assert.equal((await off.call("/me", { token })).status, 401);
  assert.equal((await off.call("/me", { token: realToken })).status, 200);
  assert.deepEqual((await off.call("/auth/personas")).body, { personas: [] });
  assert.equal((await off.call("/auth/demo", { method: "POST", json: { persona: "intern" } })).status, 404);
});

test("me needs a session: none, bad, expired and deleted all get 401", async () => {
  const user = await addUser(db, { email: "ada@x.com" });
  const token = await app.tokenFor(user);
  const key = new TextEncoder().encode(testConfig().sessionSecret);
  const claims = (now) =>
    new SignJWT({ sid: randomUUID() }).setProtectedHeader({ alg: "HS256" }).setSubject(user.id).setIssuer("company-brain")
      .setAudience("company-brain-api").setIssuedAt(now).setExpirationTime(now + 60);
  const nowS = Math.floor(Date.now() / 1000);
  assert.equal((await app.call("/me", { token: await claims(nowS).sign(key) })).status, 200);

  const bad = {
    expired: await claims(nowS - HOUR_MS / 1000).sign(key),
    wrongAudience: await claims(nowS).setAudience("elsewhere").sign(key),
    forged: await claims(nowS).sign(new TextEncoder().encode("a-guess-that-is-at-least-32-characters")),
    algNone: `${Buffer.from('{"alg":"none"}').toString("base64url")}.${token.split(".")[1]}.`,
    strangerId: await app.tokenFor({ id: randomUUID() }),
  };
  for (const [name, badToken] of Object.entries(bad)) {
    const { status, body } = await app.call("/me", { token: badToken });
    assert.deepEqual([status, body], [401, { error: "Your session has ended. Sign in again." }], name);
  }
  assert.equal((await app.call("/me", { headers: { authorization: "Basic YTpi" } })).status, 401);
  assert.equal((await app.call("/me")).status, 401);

  await db.query("delete from users where id = $1", [user.id]);
  assert.equal((await app.call("/me", { token })).status, 401);
});

test("an old token doesn't get in the way of signing in again", async () => {
  const token = "expired.or.broken";
  assert.equal((await app.call("/config", { token })).status, 200);
  const again = await app.call("/auth/google", { method: "POST", token, json: { credential: "good:s:ada@x.com" } });
  assert.equal(again.status, 200);
});

test("sign-in attempts are limited per address", async () => {
  const attempt = (ip) =>
    app.call("/auth/google", {
      method: "POST",
      json: { credential: "bad" },
      headers: { "x-forwarded-for": ip },
    });
  const statuses = [];
  for (let i = 0; i < 31; i += 1) statuses.push((await attempt("203.0.113.1")).status);
  assert.deepEqual([...new Set(statuses.slice(0, 30))], [401]);
  assert.equal(statuses[30], 429);
  assert.equal((await attempt("203.0.113.1")).body.code, "rate_limited");
  assert.equal((await attempt("203.0.113.2")).status, 401);
});

test("only listed sites may call the API from a browser", async () => {
  const origin = async (value, options = {}) =>
    (await app.call("/config", { headers: { origin: value }, ...options })).headers.get("access-control-allow-origin");
  assert.equal(await origin(ALLOWED), ALLOWED);
  for (const other of ["https://evil.example", "https://app.example.evil.example", "http://app.example", "null"]) {
    assert.equal(await origin(other), null, other);
  }

  const preflight = await fetch(`${app.base}/documents`, {
    method: "OPTIONS",
    headers: {
      origin: "https://evil.example",
      "access-control-request-method": "DELETE",
      "access-control-request-headers": "authorization",
    },
  });
  assert.equal(preflight.headers.get("access-control-allow-origin"), null);
});
