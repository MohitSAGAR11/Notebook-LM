import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { deleteExpiredGuests, GUEST_HOURS, startGuestCleanup } from "../../src/auth/guests.js";
import { principalsForEmail } from "../../src/auth/principals.js";
import { deleteAccount } from "../../src/auth/users.js";
import { GUEST_EMBED_HERE_MAX, GUEST_LIMITS } from "../../src/documents/limits.js";
import { storeUpload, uploadSourceId } from "../../src/documents/uploads.js";
import { ingestDocument } from "../../src/ingest/ingestDocument.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { createFakeLlm, testConfig, testCtx } from "../helpers/fakes.js";
import { addDocument, addMember, addSource, addUser } from "../helpers/seed.js";
import { checkOf, parsedFile, sendFile } from "../helpers/upload.js";
import { startApp } from "./app.js";

/**
 * Someone without an account may upload a file and ask about it. They must see
 * that file and nothing else, and it must be gone after a day.
 */
const HOUR_MS = 3_600_000;
const SECRET = "Project Nightjar";

let db;
let ctx;
let app;
let clock;

before(async () => {
  db = await createTestDb();
});
after(() => db.close());
beforeEach(async (t) => {
  await resetDb(db);
  clock = new Date("2026-06-01T09:00:00Z");
  ctx = testCtx({ db, now: () => clock });
  app = await startApp(ctx);
  t.after(() => app.close());
});

const later = (hours) => (clock = new Date(clock.getTime() + hours * HOUR_MS));
const enter = async (on = app) => (await on.call("/auth/guest", { method: "POST" })).body;
const upload = (token, name, content, options) => sendFile(app, token, name, content, options);
const check = (token, name, content) => app.call("/documents/check", { method: "POST", token, json: checkOf(name, content) });
const parts = (amount) => Array.from({ length: amount }, (_, i) => `# Part ${i}\n\nText ${i}.`).join("\n\n");
const ask = (token, question) => app.call("/chat", { method: "POST", token, json: { question } });
const titles = async (token) => (await app.call("/documents", { token })).body.documents.map((d) => d.title);
const count = async (table) => (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n;

test("a guest gets their own account, which can upload and is no demo person or admin", async () => {
  const { token, user } = await enter();
  const { id, email, ...rest } = user;
  assert.deepEqual(rest, {
    name: "Guest",
    pictureUrl: null,
    isAdmin: false,
    isDemo: false,
    isGuest: true,
    guestExpiresAt: "2026-06-02T09:00:00.000Z",
    personaKey: null,
    title: null,
    canUpload: true,
  });
  assert.deepEqual((await app.call("/me", { token })).body.user, user);
  const other = (await enter()).user;
  assert.notEqual(other.id, id);
  assert.notEqual(other.email, email);
});

test("a guest can ask about their own file and nobody else finds it", async () => {
  const mine = await enter();
  const { status, body } = await upload(mine.token, "Lease.md", "# Rent\n\nThe rent is 900 euros a month.");
  assert.equal(status, 201);
  assert.deepEqual(body.document.access.map((a) => a.label), ["Only you"]);
  const reply = (await ask(mine.token, "How much is the rent a month?")).body;
  assert.equal(reply.status, "answered");
  assert.deepEqual(reply.citations.map((c) => c.title), ["Lease.md"]);

  const stranger = await enter();
  const ada = await app.tokenFor(await addUser(db, { email: "ada@x.com" }));
  for (const token of [stranger.token, ada]) {
    assert.deepEqual(await titles(token), []);
    assert.equal((await app.call(`/documents/${body.document.id}`, { token })).status, 404);
    assert.equal((await app.call(`/documents/${body.document.id}`, { token, method: "DELETE" })).status, 404);
    assert.equal((await ask(token, "How much is the rent a month?")).body.status, "refused");
  }
});

test("a guest sees no document of anybody else, however widely it is shared", async () => {
  const { token, user } = await enter();
  const source = await addSource(db, { connector: "drive" });
  const grants = ["anyone", "admin", "domain:x.com", "group:all@x.com", "slack-channel:C1", "user:ada@x.com"];
  const hidden = [];
  for (const principal of grants) {
    hidden.push(
      await addDocument(db, { sourceId: source.id, title: `${SECRET} ${principal}`, principals: [principal], passages: [`${SECRET} costs 4 million.`] }),
    );
  }
  assert.deepEqual(await principalsForEmail(ctx, user.email), [`user:${user.email}`]);

  const seen = [
    await app.call("/documents", { token }),
    await ask(token, `What does ${SECRET} cost?`),
    await app.call("/conflicts", { token }),
    await app.call("/actions", { token }),
    await app.call("/gaps", { token }),
    await app.call("/suggestions", { token }),
  ];
  for (const { status, body } of seen) {
    assert.equal(status, 200);
    assert.ok(!JSON.stringify(body).includes(SECRET));
  }
  for (const { id } of hidden) assert.equal((await app.call(`/documents/${id}`, { token })).status, 404);
  assert.equal((await app.call("/sources", { token })).status, 403);
});

test("a guest address can't be given a membership or an admin's rights", async () => {
  const { user } = await enter();
  const source = await addSource(db, { connector: "drive" });
  await addMember(db, { sourceId: source.id, email: user.email, principal: "group:board@x.com" });
  const config = testConfig({ ADMIN_EMAILS: user.email, COMPANY_DOMAINS: "guest.invalid" });
  assert.deepEqual(await principalsForEmail({ db, config }, user.email), [`user:${user.email}`]);
});

test("what a guest asks isn't written down", async () => {
  const { token } = await enter();
  await upload(token, "a.txt", "The rent is 900 euros.");
  await ask(token, "How much is the rent?");
  await ask(token, "Who is the king of France?");
  assert.equal(await count("query_log"), 0);
});

test("a visit ends after a day and takes everything with it", async () => {
  const { token } = await enter();
  await upload(token, "a.txt", "Some text of a guest.");
  const ada = await addUser(db, { email: "ada@x.com" });
  await upload(await app.tokenFor(ada), "ada.txt", "Some text of Ada.");
  later(1);
  const second = await enter();
  await upload(second.token, "b.txt", "Some text of a second guest.");

  later(GUEST_HOURS - 1.5);
  assert.deepEqual(await titles(token), ["a.txt"]);
  assert.deepEqual(await deleteExpiredGuests(ctx), { guests: 0, files: 0 });

  later(0.5);
  assert.equal((await app.call("/documents", { token })).status, 401);
  assert.deepEqual(await deleteExpiredGuests(ctx), { guests: 1, files: 1 });
  const { rows } = await db.query("select title from documents order by title");
  assert.deepEqual(rows.map((r) => r.title), ["ada.txt", "b.txt"]);
  assert.equal(await count("chunks"), 2);
  assert.equal(await count("users"), 2);
});

test("an expired visit is refused even with a token that still runs, and before any cleaning", async () => {
  const { user } = await enter();
  const token = await app.tokenFor(user);
  assert.equal((await app.call("/me", { token })).status, 200);
  await db.query("update users set guest_expires_at = $1", [clock]);
  const over = await app.call("/me", { token });
  assert.equal(over.status, 401);
  assert.match(over.body.error, /deleted/);
});

test("nobody is told that their files are deleted before they are", async () => {
  const { token, user } = await enter();
  await upload(token, "a.txt", "Some text of a guest.");
  await db.query("update users set guest_expires_at = $1", [clock]);
  assert.equal((await app.call("/me", { token: await app.tokenFor(user) })).status, 401);
  assert.deepEqual([await count("documents"), await count("users")], [0, 0]);
});

test("a file isn't kept when its guest leaves while it is being read", async () => {
  const { user } = await enter();
  const file = await parsedFile("a.txt", "Some text of a guest.");
  const leaveMeanwhile = async (...args) => {
    await deleteAccount(ctx, user);
    return ingestDocument(...args);
  };
  await assert.rejects(storeUpload(ctx, { user, file }, { ingest: leaveMeanwhile }), { status: 401 });
  assert.deepEqual([await count("documents"), await count("chunks")], [0, 0]);
});

test("the cleaning runs when the next visit ends, and again in an hour when it failed", async (t) => {
  const planned = [];
  const schedule = (work, ms) => {
    planned.push({ work, ms });
    return { unref: () => {} };
  };
  const nextPlan = async (n) => {
    for (let i = 0; planned.length < n && i < 400; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(planned.length, n);
    return planned[n - 1];
  };
  await enter();
  later(4);
  startGuestCleanup(ctx, { schedule });
  const first = await nextPlan(1);
  assert.equal(first.ms, 20 * HOUR_MS);

  later(20);
  first.work();
  assert.equal((await nextPlan(2)).ms, GUEST_HOURS * HOUR_MS); // nobody left, and a new visit lasts at least that long
  assert.equal(await count("users"), 0);

  t.mock.method(console, "error", () => {});
  startGuestCleanup({ ...ctx, db: { tx: async () => { throw new Error("no database"); } } }, { schedule });
  assert.equal((await nextPlan(3)).ms, HOUR_MS);
});

test("a file that was still being read when its guest left is deleted too", async () => {
  const sourceId = await uploadSourceId(ctx);
  const left = await addDocument(db, { sourceId, principals: [], passages: ["Left behind."] });
  await db.query("update documents set owner_email = 'guest-gone@guest.invalid' where id = $1", [left.id]);
  assert.deepEqual(await deleteExpiredGuests(ctx), { guests: 0, files: 1 });
  assert.equal(await count("documents"), 0);
});

test("leaving deletes the files at once, and nobody else's", async () => {
  const { token } = await enter();
  await upload(token, "a.txt", "Some text of a guest.");
  const other = await enter();
  await upload(other.token, "b.txt", "Some text of another guest.");
  assert.equal((await app.call("/me", { method: "DELETE", token })).status, 204);
  assert.equal((await app.call("/me", { token })).status, 401);
  assert.deepEqual(await titles(other.token), ["b.txt"]);
  assert.deepEqual([await count("documents"), await count("users")], [1, 1]);

  assert.equal((await app.call("/me", { method: "DELETE" })).status, 401);
});

test("guests have little room, and can't use up what accounts have", async () => {
  const guest = await enter();
  const sourceId = await uploadSourceId(ctx);
  const store = async (email, room) => {
    const { id } = await addDocument(db, { sourceId, principals: [`user:${email}`], passages: [] });
    await db.query("update documents set owner_email = $2, room = $3 where id = $1", [id, email, room]);
    return id;
  };
  const long = parts(GUEST_LIMITS.passages + 1);
  for (const tooLong of [await check(guest.token, "long.md", long), await upload(guest.token, "long.md", long)]) {
    assert.deepEqual([tooLong.status, tooLong.body.code], [409, "upload_limit"]);
    assert.match(tooLong.body.error, /room for about 750 pages/);
  }

  const files = [];
  for (let i = 0; i < GUEST_LIMITS.files; i += 1) files.push(await store(guest.user.email, 1));
  const tooMany = await upload(guest.token, "one more.txt", "Text.");
  assert.deepEqual([tooMany.status, tooMany.body.code], [409, "upload_limit"]);
  await app.call(`/documents/${files[0]}`, { method: "DELETE", token: guest.token });
  assert.equal((await upload(guest.token, "one more.txt", "Text.")).status, 201);

  await store("guest-other@guest.invalid", GUEST_LIMITS.sharedPassages);
  const full = await upload((await enter()).token, "a.txt", "Text.");
  assert.deepEqual([full.status, full.body.code], [409, "upload_limit"]);
  const ada = await app.tokenFor(await addUser(db, { email: "ada@x.com" }));
  assert.equal((await upload(ada, "a.txt", "Text.")).status, 201);
});

test("guests are refused long before the database is too full for people with an account", async () => {
  const sizes = { used: 0.65 * 1024 ** 3, limit: 1024 ** 3 };
  const { query } = db;
  const sized = { ...db, query: (text, values) => (text.includes("pg_database_size") ? { rows: [sizes] } : query(text, values)) };
  const own = await startApp({ ...ctx, db: sized });
  try {
    const refused = await sendFile(own, (await enter()).token, "a.txt", "Text.");
    assert.deepEqual([refused.status, refused.body.code], [409, "upload_limit"]);
    assert.match(refused.body.error, /Too many people are trying/);
    const ada = await own.tokenFor(await addUser(db, { email: "ada@x.com" }));
    assert.equal((await sendFile(own, ada, "a.txt", "Text.")).status, 201);
  } finally {
    await own.close();
  }
});

test("a guest's long file needs a browser that prepares it, so guests can't keep the server busy", async () => {
  const { token } = await enter();
  const long = parts(GUEST_EMBED_HERE_MAX + 1);
  assert.equal((await check(token, "long.md", long)).body.vectors, "required");
  const refused = await upload(token, "long.md", long);
  assert.deepEqual([refused.status, refused.body.code], [422, "vectors_missing"]);
  assert.equal((await upload(token, "long.md", long, { withVectors: true })).status, 201);
});

test("guests at one address share an allowance, so a new visit doesn't bring a fresh one", async () => {
  const first = await enter();
  const second = await enter();
  for (let i = 0; i < 30; i += 1) assert.equal((await ask(first.token, "Anything?")).status, 200);
  assert.equal((await ask(second.token, "Anything?")).status, 429);
  const ada = await app.tokenFor(await addUser(db, { email: "ada@x.com" }));
  assert.equal((await ask(ada, "Anything?")).status, 200);
});

test("a guest's questions are counted by the day", async () => {
  const { token } = await enter();
  const { headers } = await ask(token, "Anything?");
  assert.match(headers.get("ratelimit-policy"), /q=30; w=86400/);
});

test("one address can't take all the room for guests, and a refused file doesn't count", async () => {
  const send = async (content, name = "a.txt") => {
    const { token } = await enter();
    return (await upload(token, name, content)).status;
  };
  assert.equal(await send("Text.", "a.exe"), 400);
  for (let i = 0; i < GUEST_LIMITS.filesPerDay; i += 1) assert.equal(await send(`Text ${i}.`), 201);
  assert.equal(await send("One more."), 429);
  assert.ok(GUEST_LIMITS.filesPerDay * GUEST_LIMITS.passages <= GUEST_LIMITS.sharedPassages / 2);
  const ada = await app.tokenFor(await addUser(db, { email: "ada@x.com" }));
  assert.equal((await upload(ada, "a.txt", "Text.")).status, 201);
});

test("a guest who hangs up before the answer is counted too, because the file is kept", async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const { embedTexts } = ctx.embedder;
  for (let i = 0; i < GUEST_LIMITS.filesPerDay; i += 1) {
    const { token } = await enter();
    const leaving = new AbortController();
    ctx.embedder.embedTexts = async (texts) => {
      leaving.abort();
      await wait(50); // until the server has noticed
      return embedTexts(texts);
    };
    await assert.rejects(upload(token, "a.txt", `Text ${i}.`, { signal: leaving.signal }), { name: "AbortError" });
    while ((await count("documents")) <= i) await wait(10);
  }
  assert.equal((await upload((await enter()).token, "a.txt", "One more.")).status, 429);
});

test("one address can't start visits without end", async () => {
  let last;
  for (let i = 0; i < 21; i += 1) last = await app.call("/auth/guest", { method: "POST" });
  assert.deepEqual([last.status, last.body.code], [429, "rate_limited"]);
});

test("guests can be switched off, also for those already here", async () => {
  const { token } = await enter();
  for (const env of [{ GUEST_MODE: "false" }, { DEMO_MODE: "false" }]) {
    const closed = await startApp({ ...ctx, config: testConfig(env) });
    try {
      assert.equal((await closed.call("/config")).body.guest, null);
      assert.equal((await closed.call("/auth/guest", { method: "POST" })).status, 404);
      assert.equal((await closed.call("/me", { token })).status, 401);
    } finally {
      await closed.close();
    }
  }
  const { hours, maxFiles } = (await app.call("/config")).body.guest;
  assert.deepEqual([hours, maxFiles], [GUEST_HOURS, GUEST_LIMITS.files]);
});

test("a guest's words go only to a private language model", async () => {
  const llm = createFakeLlm(["How much is the rent a month?", "It is 900 euros [1]."]);
  const own = await startApp({ ...ctx, llm });
  try {
    const { token } = await enter(own);
    await upload(token, "a.txt", "The rent is 900 euros a month.");
    const json = { question: "And what about it?", history: [{ role: "user", content: "How much is the rent a month?" }] };
    await own.call("/chat", { method: "POST", token, json });
    assert.deepEqual(llm.requests.map((r) => [r.purpose, r.isPrivate]), [["rewrite", true], ["answer", true]]);
  } finally {
    await own.close();
  }
});
