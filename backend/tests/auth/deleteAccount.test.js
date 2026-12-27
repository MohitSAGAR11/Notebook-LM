import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { deleteExpiredGuests } from "../../src/auth/guests.js";
import { personKey } from "../../src/auth/rateLimit.js";
import { deleteAccount, signInWithGoogle, toPublicUser } from "../../src/auth/users.js";
import { uploadDocument } from "../../src/documents/uploads.js";
import { ingestDocument } from "../../src/ingest/ingestDocument.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testCtx } from "../helpers/fakes.js";
import { addSource, addUser } from "../helpers/seed.js";
import { startApp } from "./app.js";

/** The privacy page promises that "Delete my account" leaves nothing of the person behind. */
let db;
let ctx;
let app;

before(async () => {
  db = await createTestDb();
});
after(() => db.close());
beforeEach(async (t) => {
  await resetDb(db);
  ctx = testCtx({ db });
  app = await startApp(ctx);
  t.after(() => app.close());
});

const count = async (table) => (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n;
const leave = (token) => app.call("/me", { method: "DELETE", token });
const fileOf = (text) => ({ name: "notes.txt", buffer: Buffer.from(text) });

async function person(email) {
  const user = await addUser(db, { email });
  const token = await app.tokenFor(user);
  await uploadDocument(ctx, { user, file: fileOf(`The rent of ${email} is 900 euros.`) });
  assert.equal((await app.call("/chat", { method: "POST", token, json: { question: `What is the rent of ${email}?` } })).status, 200);
  return { user, token };
}

async function addDraft(user) {
  const { id } = await addSource(db, { connector: "slack" });
  await db.query(
    `insert into actions (kind, requested_by, source_id, channel_id, thread_ts, question, draft)
     values ('slack_reply', $1, $2, 'C1', '1.0', 'A question', 'An answer')`,
    [user.id, id],
  );
}

test("deleting an account takes its files, questions and drafts along, and nobody else's", async () => {
  const ada = await person("ada@x.com");
  const ben = await person("ben@x.com");
  await addDraft(ada.user);
  await addDraft(ben.user);

  assert.equal((await leave(ada.token)).status, 204);
  assert.equal((await app.call("/me", { token: ada.token })).status, 401);
  for (const table of ["users", "documents", "query_log", "actions"]) assert.equal(await count(table), 1, table);
  const { rows } = await db.query("select u.email, q.question from users u join query_log q on q.user_id = u.id");
  assert.deepEqual(rows, [{ email: "ben@x.com", question: "What is the rent of ben@x.com?" }]);
});

test("a demo person can't be deleted, because everybody shares them", async () => {
  const ivy = await addUser(db, { email: "ivy@demo.example", personaKey: "intern" });
  assert.equal((await leave(await app.tokenFor(ivy))).status, 403);
  await deleteAccount(ctx, ivy);
  assert.equal(await count("users"), 1);
});

test("a file that is still being read when its owner deletes the account isn't kept", async () => {
  const user = await addUser(db, { email: "ada@x.com" });
  const leaveMeanwhile = async (...args) => {
    await deleteAccount(ctx, user);
    return ingestDocument(...args);
  };
  await assert.rejects(uploadDocument(ctx, { user, file: fileOf("Some text.") }, { ingest: leaveMeanwhile }), { status: 401 });
  assert.deepEqual([await count("documents"), await count("chunks")], [0, 0]);
});

test("a late upload doesn't take the files of someone who signed up again", async () => {
  const user = await addUser(db, { email: "ada@x.com" });
  const returnMeanwhile = async (...args) => {
    await deleteAccount(ctx, user);
    const again = await addUser(db, { email: "ada@x.com" });
    await uploadDocument(ctx, { user: again, file: { name: "new.txt", buffer: Buffer.from("A new file.") } });
    return ingestDocument(...args);
  };
  await assert.rejects(uploadDocument(ctx, { user, file: fileOf("Some text.") }, { ingest: returnMeanwhile }), { status: 401 });
  const { rows } = await db.query("select title from documents");
  assert.deepEqual(rows, [{ title: "new.txt" }]);
});

test("a file stored under an address the person has since changed goes too", async () => {
  const user = await addUser(db, { email: "ada@x.com" });
  await uploadDocument(ctx, { user, file: fileOf("Some text.") });
  await db.query("update users set email = 'ada@new.com' where id = $1", [user.id]);
  await deleteAccount(ctx, user);
  assert.equal(await count("documents"), 0);
});

test("a file whose owner is gone is deleted by the next cleaning, and the others stay", async () => {
  const ada = await addUser(db, { email: "ada@x.com" });
  const ben = await addUser(db, { email: "ben@x.com" });
  await uploadDocument(ctx, { user: ada, file: fileOf("Ada's text.") });
  await uploadDocument(ctx, { user: ben, file: fileOf("Ben's text.") });
  await db.query("delete from users where id = $1", [ada.id]); // as if the server stopped halfway
  assert.deepEqual(await deleteExpiredGuests(ctx), { guests: 0, files: 1 });
  const { rows } = await db.query("select owner_email from documents");
  assert.deepEqual(rows, [{ owner_email: "ben@x.com" }]);
});

test("signing in again after the deletion starts an empty account, without a fresh allowance", async () => {
  const identity = { sub: "g-1", email: "ada@x.com", emailVerified: true, name: "Ada" };
  const first = await signInWithGoogle(ctx, identity);
  await uploadDocument(ctx, { user: first, file: fileOf("Some text.") });
  await deleteAccount(ctx, first);
  const second = await signInWithGoogle(ctx, identity);
  assert.notEqual(second.id, first.id);
  assert.equal(await count("documents"), 0);
  const [before, after] = [first, second].map((user) => personKey({ user: toPublicUser(ctx.config, user), ip: "203.0.113.7" }));
  assert.equal(after, before);
});

test("a file isn't kept under an address its owner has just left", async () => {
  const user = await addUser(db, { email: "ada@x.com" });
  const moveMeanwhile = async (...args) => {
    await db.query("update users set email = 'ada@new.com' where id = $1", [user.id]);
    return ingestDocument(...args);
  };
  await assert.rejects(uploadDocument(ctx, { user, file: fileOf("Some text.") }, { ingest: moveMeanwhile }), { status: 401 });
  assert.equal(await count("documents"), 0);
});
