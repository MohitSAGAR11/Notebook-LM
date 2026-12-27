import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { principalsForEmail } from "../../src/auth/principals.js";
import { findPersona, listPersonas, signInWithGoogle, toPublicUser } from "../../src/auth/users.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testConfig, testCtx } from "../helpers/fakes.js";
import { addDocument, addSource, addUser } from "../helpers/seed.js";

let db;
let ctx;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(async () => {
  await resetDb(db);
  ctx = testCtx({ db });
});

const google = (overrides = {}) => ({
  sub: "sub-ada",
  email: "ada@x.com",
  emailVerified: true,
  name: "Ada",
  picture: "https://pics.example/ada",
  hostedDomain: null,
  ...overrides,
});
const users = async () => (await db.query("select * from users order by created_at")).rows;
const refused = (promise, status) => assert.rejects(promise, (err) => err.status === status);

/** A file uploaded by `email`, visible to them alone. */
async function addUpload(email, title = `${email}'s file`) {
  const { rows } = await db.query("select * from sources where connector = 'upload'");
  const source = rows[0] ?? (await addSource(db));
  const doc = await addDocument(db, { sourceId: source.id, title, principals: [`user:${email}`], passages: ["private"] });
  await db.query("update documents set owner_email = $2 where id = $1", [doc.id, email]);
  return doc;
}
const grantsOf = async (doc) =>
  (await db.query("select principal from document_acl where document_id = $1", [doc.id])).rows.map((r) => r.principal);

test("the first sign-in creates the account, the next one updates it", async () => {
  const first = await signInWithGoogle(ctx, google());
  const second = await signInWithGoogle(ctx, google({ name: "Ada L.", hostedDomain: "x.com" }));
  assert.equal(second.id, first.id);
  assert.equal(second.name, "Ada L.");
  assert.equal(second.hosted_domain, "x.com");
  assert.ok(second.last_seen_at);
  assert.equal((await users()).length, 1);
});

test("leaving the Workspace removes the domain at the next sign-in", async () => {
  await signInWithGoogle(ctx, google({ hostedDomain: "x.com" }));
  assert.ok((await principalsForEmail(ctx, "ada@x.com")).includes("domain:x.com"));
  await signInWithGoogle(ctx, google({ hostedDomain: null }));
  assert.ok(!(await principalsForEmail(ctx, "ada@x.com")).includes("domain:x.com"));
});

test("a second Google account with the same address can't take the account over", async () => {
  const ada = await signInWithGoogle(ctx, google());
  await assert.rejects(
    signInWithGoogle(ctx, google({ sub: "sub-stranger", name: "Stranger" })),
    (err) => err.status === 409 && err.code === "email_taken",
  );
  assert.deepEqual(await users(), [ada]);
});

test("an address change keeps the account and drops what the old address could see", async () => {
  const before = await signInWithGoogle(ctx, google());
  const after = await signInWithGoogle(ctx, google({ email: "ada.lovelace@x.com" }));
  assert.equal(after.id, before.id);
  assert.equal(after.email, "ada.lovelace@x.com");
  assert.ok(!(await principalsForEmail(ctx, after.email)).includes("user:ada@x.com"));
});

test("after an address change, uploads follow the person, not the address", async () => {
  await signInWithGoogle(ctx, google());
  const upload = await addUpload("ada@x.com");
  await signInWithGoogle(ctx, google({ email: "ada.lovelace@x.com" }));

  // Someone new is given the old address.
  const newcomer = await signInWithGoogle(ctx, google({ sub: "sub-newcomer" }));
  assert.equal(newcomer.email, "ada@x.com");
  assert.deepEqual(await grantsOf(upload), ["user:ada.lovelace@x.com"]);
});

test("an address change never touches grants that came from Drive", async () => {
  await signInWithGoogle(ctx, google());
  const drive = await addSource(db, { connector: "drive" });
  const doc = await addDocument(db, { sourceId: drive.id, principals: ["user:ada@x.com"], passages: ["shared"] });
  await signInWithGoogle(ctx, google({ email: "ada.lovelace@x.com" }));
  assert.deepEqual(await grantsOf(doc), ["user:ada@x.com"]);
});

test("moving to an address another account holds is refused and changes nothing", async () => {
  await signInWithGoogle(ctx, google());
  await signInWithGoogle(ctx, google({ sub: "sub-bob", email: "bob@x.com" }));
  const before = await users();
  await refused(signInWithGoogle(ctx, google({ email: "bob@x.com" })), 409);
  assert.deepEqual(await users(), before);
});

test("a new account doesn't inherit the uploads of a removed one", async (t) => {
  t.mock.method(console, "warn", () => {});
  await signInWithGoogle(ctx, google());
  const upload = await addUpload("ada@x.com");
  const bobs = await addUpload("bob@x.com");
  await db.query("delete from users");

  await signInWithGoogle(ctx, google({ sub: "sub-newcomer" }));
  assert.deepEqual(await grantsOf(upload), []);
  assert.deepEqual(await grantsOf(bobs), ["user:bob@x.com"]);
});

test("a row without a Google account yet is linked by email, once", async () => {
  const waiting = await addUser(db, { email: "ada@x.com" });
  assert.equal((await signInWithGoogle(ctx, google())).id, waiting.id);
  await refused(signInWithGoogle(ctx, google({ sub: "sub-stranger" })), 409);
});

test("a demo persona's address can't be claimed through Google", async () => {
  const persona = await addUser(db, { email: "ivy@demo.example", personaKey: "intern" });
  await refused(signInWithGoogle(ctx, google({ email: "ivy@demo.example" })), 409);
  await signInWithGoogle(ctx, google());
  await refused(signInWithGoogle(ctx, google({ email: "ivy@demo.example" })), 409);
  const row = (await users()).find((user) => user.id === persona.id);
  assert.equal(row.google_sub, null);
});

test("an identity Google didn't verify is refused even if it gets this far", async () => {
  await refused(signInWithGoogle(ctx, google({ emailVerified: false })), 403);
  await refused(signInWithGoogle(ctx, google({ email: "nonsense" })), 403);
  assert.deepEqual(await users(), []);
});

test("many first sign-ins at once make one account", async () => {
  const rows = await Promise.all(Array.from({ length: 8 }, () => signInWithGoogle(ctx, google())));
  assert.equal(new Set(rows.map((row) => row.id)).size, 1);
});

test("two accounts racing for one address: one wins, the other is refused", async () => {
  const results = await Promise.allSettled(["a", "b"].map((sub) => signInWithGoogle(ctx, google({ sub }))));
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(results.find((r) => r.status === "rejected").reason.status, 409);
});

test("personas are listed in a fixed order and only while the demo is on", async () => {
  await addUser(db, { email: "cleo@demo.example", personaKey: "ceo", personaTitle: "CEO" });
  await addUser(db, { email: "ivy@demo.example", personaKey: "intern" });
  await addUser(db, { email: "real@x.com" });
  assert.deepEqual((await listPersonas(ctx)).map((p) => p.key), ["intern", "ceo"]);
  assert.equal((await findPersona(ctx, "ceo")).email, "cleo@demo.example");
  assert.equal(await findPersona(ctx, "nobody"), null);

  const off = testCtx({ db, config: testConfig({ DEMO_MODE: "false" }) });
  assert.deepEqual(await listPersonas(off), []);
  assert.equal(await findPersona(off, "ceo"), null);
});

test("the public user has the contract's fields and no internals", async () => {
  const config = testConfig({ ADMIN_EMAILS: "ada@x.com,ivy@demo.example" });
  assert.equal(toPublicUser(config, await signInWithGoogle(ctx, google({ hostedDomain: null }))).isAdmin, false);
  const ada = toPublicUser(config, await signInWithGoogle(ctx, google({ hostedDomain: "x.com" })));
  const { id, ...rest } = ada;
  assert.ok(id);
  assert.deepEqual(rest, {
    email: "ada@x.com",
    name: "Ada",
    pictureUrl: "https://pics.example/ada",
    isAdmin: true,
    isDemo: false,
    isGuest: false,
    guestExpiresAt: null,
    personaKey: null,
    title: null,
    canUpload: true,
  });
  const ivy = toPublicUser(
    config,
    await addUser(db, { email: "ivy@demo.example", personaKey: "intern", personaTitle: "Intern" }),
  );
  assert.deepEqual([ivy.isAdmin, ivy.isDemo, ivy.canUpload, ivy.title], [false, true, false, "Intern"]);
});
