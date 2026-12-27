import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { assertPrincipals, normalizeEmail, principalsForEmail, visibleTo } from "../src/auth/principals.js";
import { loadConfig } from "../src/config.js";
import { createDb } from "../src/db/client.js";
import { migrate } from "../src/db/migrate.js";
import { SecretBox } from "../src/lib/crypto.js";
import { createTestDb, resetDb } from "./helpers/db.js";
import { testConfig, testCtx } from "./helpers/fakes.js";
import { addDocument, addMember, addSource, addUser } from "./helpers/seed.js";

let db;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(() => resetDb(db));

test("migrations are applied once", async () => {
  assert.deepEqual(await migrate(db), []);
});

test("a failed transaction leaves nothing behind", async () => {
  await assert.rejects(
    db.tx(async (tx) => {
      await tx.query("insert into sources (connector, name) values ('upload', 'x')");
      throw new Error("stop");
    }),
    /stop/,
  );
  assert.equal((await db.query("select 1 from sources")).rows.length, 0);
});

test("production without a database fails with a 503, not a crash", async () => {
  const missing = await createDb({ isProduction: true });
  await assert.rejects(missing.query("select 1"), (err) => err.status === 503);
});

test("a real person gets user, anyone and their memberships", async () => {
  const source = await addSource(db);
  await addMember(db, { sourceId: source.id, email: "a@x.com", principal: "group:hr@x.com" });
  const principals = await principalsForEmail(testCtx({ db }), " A@X.com ");
  assert.deepEqual(principals.sort(), ["anyone", "group:hr@x.com", "user:a@x.com"]);
});

test("a matching address alone does not grant the company domain", async () => {
  await addUser(db, { email: "impostor@x.com" });
  await addUser(db, { email: "real@x.com", hostedDomain: "x.com" });
  const ctx = testCtx({ db });
  assert.ok(!(await principalsForEmail(ctx, "impostor@x.com")).includes("domain:x.com"));
  assert.ok((await principalsForEmail(ctx, "real@x.com")).includes("domain:x.com"));
});

test("admins come from config, and personas are never admin or anyone", async () => {
  const config = testConfig({ ADMIN_EMAILS: "boss@x.com,ivy@demo.example" });
  const ctx = testCtx({ db, config });
  await addUser(db, { email: "boss@x.com", hostedDomain: "x.com" });
  await addUser(db, { email: "ivy@demo.example", personaKey: "intern" });
  assert.ok((await principalsForEmail(ctx, "boss@x.com")).includes("admin"));
  assert.deepEqual((await principalsForEmail(ctx, "ivy@demo.example")).sort(), [
    "domain:demo.example",
    "user:ivy@demo.example",
  ]);
});

test("an admin address counts only when Google vouches for who holds it", async () => {
  const config = testConfig({ ADMIN_EMAILS: "boss@x.com,owner@gmail.com" });
  const ctx = testCtx({ db, config });
  // A personal Google account opened with a company address: no Workspace claim.
  await addUser(db, { email: "boss@x.com" });
  assert.ok(!(await principalsForEmail(ctx, "boss@x.com")).includes("admin"));
  assert.ok((await principalsForEmail(ctx, "owner@gmail.com")).includes("admin"));
});

test("look-alike letters never turn into someone else's address", async () => {
  assert.equal(normalizeEmail("mi\u212Ae@x.com"), null); // Kelvin sign lower-cases to "k"
  assert.equal(normalizeEmail("m\u0131ke@x.com"), null);
  assert.equal(normalizeEmail("mike\u0000@x.com"), null);
  assert.equal(normalizeEmail(" Mike@X.com "), "mike@x.com");
});

test("an unusable email matches nothing", async () => {
  assert.deepEqual(await principalsForEmail(testCtx({ db }), "not-an-email"), []);
  assert.throws(() => assertPrincipals([]), /without a list/);
  assert.throws(() => assertPrincipals(undefined), /without a list/);
});

test("the visibility condition follows the ACL and its removal", async () => {
  const source = await addSource(db);
  const doc = await addDocument(db, { sourceId: source.id, principals: ["user:a@x.com"], passages: ["hello"] });
  const visible = async (p) =>
    (await db.query(`select d.id from documents d where ${visibleTo("d", "$1")}`, [p])).rows.length;
  assert.equal(await visible(["user:a@x.com"]), 1);
  assert.equal(await visible(["user:b@x.com", "anyone"]), 0);
  await db.query("delete from document_acl where document_id = $1", [doc.id]);
  assert.equal(await visible(["user:a@x.com"]), 0);
});

test("the schema rejects memberships and grants it can't interpret", async () => {
  const source = await addSource(db);
  await assert.rejects(addMember(db, { sourceId: source.id, email: "a@x.com", principal: "admin" }));
  await assert.rejects(addDocument(db, { sourceId: source.id, principals: ["everyone"], passages: [] }));
});

test("sealed credentials open only with the same key and context", () => {
  const box = new SecretBox("k".repeat(32));
  const sealed = box.seal("token", "source-1");
  assert.equal(box.open(sealed, "source-1"), "token");
  assert.equal(box.open(sealed, "source-2"), null);
  assert.equal(new SecretBox("z".repeat(32)).open(sealed, "source-1"), null);
});

test("a server on Render is always production, so it never starts the embedded database", () => {
  assert.equal(loadConfig({ RENDER_EXTERNAL_URL: "https://x.onrender.com" }).isProduction, true);
  assert.equal(loadConfig({ NODE_ENV: "production" }).isProduction, true);
  assert.equal(loadConfig({}).isProduction, false);
});
