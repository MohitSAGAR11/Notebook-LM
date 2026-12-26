import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { conflictsForDocuments, listConflicts, setConflictStatus } from "../../src/conflicts/read.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testCtx } from "../helpers/fakes.js";
import { addDocument, addSource, addUser } from "../helpers/seed.js";

let db;
let ctx;
let open;
let secret;
before(async () => {
  db = await createTestDb();
  ctx = testCtx({ db });
});
after(() => db.close());
beforeEach(async () => {
  await resetDb(db);
  const source = await addSource(db);
  const add = (title, principals) => addDocument(db, { sourceId: source.id, title, principals, passages: [`${title} text`] });
  open = await add("Handbook", ["domain:x.com"]);
  secret = await add("Board memo", ["user:ceo@x.com"]);
});

const INTERN = ["user:intern@x.com", "domain:x.com"];
const CEO = ["user:ceo@x.com", "domain:x.com"];

async function addConflict(a, b, { status = "open", stage = "confirmed", isSample = false } = {}) {
  const { rows } = await db.query(
    `insert into conflicts (chunk_a, chunk_b, document_a, document_b, topic, summary, claim_a, claim_b, stage, status, is_sample)
     values ($1, $2, $3, $4, 'Bonus', 'They disagree.', 'claim a', 'claim b', $5, $6, $7) returning id`,
    [a.chunks[0].id, b.chunks[0].id, a.id, b.id, stage, status, isSample],
  );
  return rows[0].id;
}
const setDate = (doc, date) => db.query("update documents set source_updated_at = $2 where id = $1", [doc.id, date]);

for (const [name, order] of [["first", () => [secret, open]], ["second", () => [open, secret]]]) {
  test(`someone who can't see the ${name} document gets nothing, not even a count`, async () => {
    await addConflict(...order());
    assert.deepEqual(await listConflicts(ctx, { principals: INTERN }), []);
    assert.deepEqual(await conflictsForDocuments(ctx, { principals: INTERN, documentIds: [open.id] }), []);
    assert.equal((await listConflicts(ctx, { principals: CEO })).length, 1);
  });
}

test("the conflict has the agreed shape", async () => {
  await addConflict(open, secret);
  await setDate(open, "2025-01-01");
  await setDate(secret, "2026-01-01");
  const [conflict] = await listConflicts(ctx, { principals: CEO });
  assert.deepEqual(Object.keys(conflict).sort(), ["a", "b", "detectedAt", "id", "isSample", "newer", "stage", "status", "summary", "topic"]);
  assert.deepEqual(conflict.a, {
    documentId: open.id,
    title: "Handbook",
    url: null,
    updatedAt: new Date("2025-01-01"),
    claim: "claim a",
    text: "Handbook text",
  });
  assert.equal(conflict.newer, "b");
  assert.equal(conflict.isSample, false);
});

/** What both readers give someone, as ids. They must always agree. */
async function shownTo(principals) {
  const listed = (await listConflicts(ctx, { principals })).map((c) => c.id);
  const underAnswer = (await conflictsForDocuments(ctx, { principals, documentIds: [open.id] })).map((c) => c.id);
  assert.deepEqual(underAnswer, listed);
  return listed;
}
const addPersona = async (email) => {
  await addUser(db, { email, personaKey: email.split("@")[0] });
  return [`user:${email}`, "domain:x.com"];
};

test("a confirmed conflict is shown to everyone who can see both documents", async () => {
  const id = await addConflict(open, secret);
  assert.deepEqual(await shownTo(CEO), [id]);
  assert.deepEqual(await shownTo([...CEO, "admin"]), [id]);
  assert.deepEqual(await shownTo(INTERN), []);
});

test("an unconfirmed finding is shown to admins only", async () => {
  const id = await addConflict(open, secret, { stage: "candidate" });
  assert.deepEqual(await shownTo(CEO), []);
  assert.deepEqual(await shownTo([...CEO, "admin"]), [id]);
});

test("an admin who can't see both documents doesn't see the finding either", async () => {
  await addConflict(open, secret, { stage: "candidate" });
  assert.deepEqual(await shownTo([...INTERN, "admin"]), []);
});

test("a sample is shown to demo personas and not to other people", async () => {
  const persona = await addPersona("ceo@x.com");
  await addUser(db, { email: "board@x.com" });
  await db.query("insert into document_acl (document_id, principal) values ($1, 'user:board@x.com')", [secret.id]);
  const id = await addConflict(open, secret, { stage: "candidate", isSample: true });
  assert.deepEqual(await shownTo(persona), [id]);
  assert.equal((await listConflicts(ctx, { principals: persona }))[0].isSample, true);
  assert.deepEqual(await shownTo(["user:board@x.com", "domain:x.com"]), []);
});

test("a demo persona sees neither real findings nor samples about hidden documents", async () => {
  await addConflict(open, secret, { stage: "candidate" });
  assert.deepEqual(await shownTo(await addPersona("ceo@x.com")), []);
  await db.query("update conflicts set is_sample = true");
  assert.deepEqual(await shownTo(await addPersona("intern@x.com")), []);
});

test("a finding someone can't see can't be decided by them", async () => {
  const conflictId = await addConflict(open, secret, { stage: "candidate" });
  const user = await addUser(db, { email: "ceo@x.com" });
  const decide = (principals) => setConflictStatus(ctx, { principals, conflictId, status: "dismissed", userId: user.id });
  await assert.rejects(decide(CEO), (err) => err.status === 404);
  assert.equal((await db.query("select status from conflicts")).rows[0].status, "open");
  assert.equal((await decide([...CEO, "admin"])).status, "dismissed");
});

test("newer is unknown when a date is missing or both are the same", async () => {
  await addConflict(open, secret);
  await setDate(open, "2025-01-01");
  await setDate(secret, "2025-01-01");
  assert.equal((await listConflicts(ctx, { principals: CEO }))[0].newer, null);
  await setDate(secret, null);
  assert.equal((await listConflicts(ctx, { principals: CEO }))[0].newer, null);
});

test("revoking one grant hides the conflict at once", async () => {
  await addConflict(open, secret);
  await db.query("delete from document_acl where document_id = $1", [secret.id]);
  assert.deepEqual(await listConflicts(ctx, { principals: CEO }), []);
});

test("an answer only mentions open conflicts about its own documents", async () => {
  await addConflict(open, secret, { status: "dismissed" });
  assert.deepEqual(await conflictsForDocuments(ctx, { principals: CEO, documentIds: [open.id] }), []);
  await db.query("update conflicts set status = 'open'");
  assert.equal((await conflictsForDocuments(ctx, { principals: CEO, documentIds: [secret.id] })).length, 1);
  assert.deepEqual(await conflictsForDocuments(ctx, { principals: CEO, documentIds: [] }), []);
});

test("reading without principals is refused", async () => {
  await assert.rejects(listConflicts(ctx, {}), /without a list/);
  await assert.rejects(conflictsForDocuments(ctx, { principals: [], documentIds: [open.id] }), /without a list/);
});

test("a decision is recorded, and reopening clears it", async () => {
  const id = await addConflict(open, secret);
  const admin = await addUser(db, { email: "ceo@x.com" });
  const decided = await setConflictStatus(ctx, { principals: CEO, conflictId: id, status: "resolved", userId: admin.id });
  assert.equal(decided.status, "resolved");
  assert.equal((await db.query("select decided_by from conflicts")).rows[0].decided_by, admin.id);
  await setConflictStatus(ctx, { principals: CEO, conflictId: id, status: "open", userId: admin.id });
  const { rows } = await db.query("select status, decided_by, decided_at from conflicts");
  assert.deepEqual(rows[0], { status: "open", decided_by: null, decided_at: null });
});

test("a conflict someone can't see can't be decided, and looks like it doesn't exist", async () => {
  const id = await addConflict(open, secret);
  const user = await addUser(db, { email: "intern@x.com" });
  const attempt = (conflictId) =>
    setConflictStatus(ctx, { principals: INTERN, conflictId, status: "dismissed", userId: user.id });
  await assert.rejects(attempt(id), (err) => err.status === 404);
  await assert.rejects(attempt("not-a-uuid"), (err) => err.status === 404);
  assert.equal((await db.query("select status from conflicts")).rows[0].status, "open");
});
