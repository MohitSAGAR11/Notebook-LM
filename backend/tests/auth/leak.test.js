import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testConfig, testCtx } from "../helpers/fakes.js";
import { addDocument, addMember, addSource, addUser } from "../helpers/seed.js";
import { startApp } from "./app.js";

/**
 * The promise this project makes, checked through the real HTTP app: nobody
 * learns that a document they can't see exists, and losing access counts from
 * the very next request.
 */
const SECRET = "Project Nightjar";
const ADMIN = "root@x.com";

let db;
let app;
let alice;
let bob;
let ivy;
let hr;
let secret;
let source;
const tokens = {};

before(async () => {
  db = await createTestDb();
  app = await startApp(testCtx({ db, config: testConfig({ ADMIN_EMAILS: `${ADMIN},ivy@demo.example` }) }));
});
after(async () => {
  await app.close();
  await db.close();
});
beforeEach(async () => {
  await resetDb(db);
  source = await addSource(db);
  alice = await addUser(db, { email: "alice@x.com" });
  bob = await addUser(db, { email: "bob@x.com" });
  hr = await addUser(db, { email: "hana@x.com" });
  ivy = await addUser(db, { email: "ivy@demo.example", personaKey: "intern" });
  for (const [name, user] of Object.entries({ alice, bob, hr, ivy })) tokens[name] = await app.tokenFor(user);
  secret = await addDocument(db, {
    sourceId: source.id,
    title: `${SECRET} budget`,
    url: "https://files.example/nightjar",
    principals: ["user:bob@x.com"],
    passages: [`${SECRET} costs 4 million.`],
  });
  await db.query("update documents set owner_email = 'bob@x.com' where id = $1", [secret.id]);
});

const list = async (token) => (await app.call("/documents", { token })).body.documents;
const read = (token, id = secret.id) => app.call(`/documents/${id}`, { token });
const remove = (token, id = secret.id) => app.call(`/documents/${id}`, { token, method: "DELETE" });
const stillStored = async (id = secret.id) =>
  (await db.query("select 1 from documents where id = $1", [id])).rows.length === 1;

/** Everything one person can get out of the document routes, as text. */
async function everythingFor(token) {
  const { body } = await app.call("/documents", { token });
  const pages = await Promise.all(body.documents.map((doc) => read(token, doc.id)));
  return JSON.stringify([body, pages.map((page) => page.body)]);
}

test("the person it was shared with can list, open and read it", async () => {
  assert.deepEqual((await list(tokens.bob)).map((doc) => doc.title), [`${SECRET} budget`]);
  const { status, body } = await read(tokens.bob);
  assert.equal(status, 200);
  assert.deepEqual(body.passages, [
    { id: secret.chunks[0].id, index: 0, heading: null, page: null, text: `${SECRET} costs 4 million.` },
  ]);
});

test("nobody else can list, open or delete it, or see a trace of it", async () => {
  for (const name of ["alice", "hr", "ivy"]) {
    assert.deepEqual(await list(tokens[name]), [], name);
    assert.ok(!(await everythingFor(tokens[name])).includes("Nightjar"), name);
    assert.equal((await read(tokens[name])).status, 404, name);
  }
  assert.equal((await remove(tokens.alice)).status, 404);
  assert.equal((await remove(tokens.ivy)).status, 403);
  assert.ok(await stillStored());
});

test("a hidden document and a missing one get the same answer, byte for byte", async () => {
  for (const act of [read, remove]) {
    const hidden = await act(tokens.alice);
    const answers = await Promise.all([randomUUID(), "not-a-uuid", "0"].map((id) => act(tokens.alice, id)));
    for (const missing of answers) {
      assert.deepEqual([missing.status, missing.body], [hidden.status, hidden.body]);
      assert.deepEqual([...missing.headers.keys()].sort(), [...hidden.headers.keys()].sort());
    }
  }
  // A persona may delete nothing, so it can't use delete to probe either.
  const [hidden, missing] = [await remove(tokens.ivy), await remove(tokens.ivy, randomUUID())];
  assert.deepEqual([hidden.status, hidden.body], [missing.status, missing.body]);
});

test("without a session there are no documents at all", async () => {
  await db.query("insert into document_acl values ($1, 'anyone')", [secret.id]);
  for (const token of [undefined, "a.b.c"]) {
    assert.equal((await app.call("/documents", { token })).status, 401);
    assert.equal((await read(token)).status, 401);
    assert.equal((await remove(token)).status, 401);
  }
  assert.ok(await stillStored());
});

test("removing a grant changes the next request with the same token", async () => {
  await db.query("insert into document_acl values ($1, 'user:alice@x.com')", [secret.id]);
  assert.equal((await read(tokens.alice)).status, 200);
  await db.query("delete from document_acl where document_id = $1 and principal = 'user:alice@x.com'", [secret.id]);
  assert.equal((await read(tokens.alice)).status, 404);
  assert.deepEqual(await list(tokens.alice), []);
  assert.equal((await read(tokens.bob)).status, 200);
});

test("removing a membership changes the next request with the same token", async () => {
  await db.query("insert into document_acl values ($1, 'group:hr@x.com')", [secret.id]);
  await addMember(db, { sourceId: source.id, email: "hana@x.com", principal: "group:hr@x.com" });
  assert.equal((await list(tokens.hr)).length, 1);
  await db.query("delete from principal_members where member_email = 'hana@x.com'");
  assert.deepEqual(await list(tokens.hr), []);
  assert.equal((await read(tokens.hr)).status, 404);
});

test("the same token stops working for the domain when the Workspace claim goes", async () => {
  await db.query("insert into document_acl values ($1, 'domain:x.com')", [secret.id]);
  assert.equal((await read(tokens.alice)).status, 404); // a matching address isn't membership
  await db.query("update users set hosted_domain = 'x.com' where id = $1", [alice.id]);
  assert.equal((await read(tokens.alice)).status, 200);
  await db.query("update users set hosted_domain = null where id = $1", [alice.id]);
  assert.equal((await read(tokens.alice)).status, 404);
});

test("a reader isn't told who else a document is shared with", async () => {
  await db.query("insert into document_acl values ($1, 'user:alice@x.com'), ($1, 'group:layoffs@x.com')", [secret.id]);
  const seen = await everythingFor(tokens.alice);
  assert.ok(seen.includes(SECRET));
  assert.ok(!seen.includes("bob@x.com"));
  assert.ok(!/layoffs/i.test(seen));

  const [mine] = await list(tokens.bob);
  assert.deepEqual(mine.access.map((entry) => entry.label), ["Layoffs group", "alice@x.com", "You"]);
  assert.equal(mine.isMine, true);
});

test("files whose permissions couldn't be read reach admins only, and personas are never admins", async () => {
  await db.query("update document_acl set principal = 'admin' where document_id = $1", [secret.id]);
  await db.query("update documents set acl_status = 'unreadable', acl_note = 'Group unknown' where id = $1", [secret.id]);
  const admin = await addUser(db, { email: ADMIN });
  const root = await app.tokenFor(admin);
  assert.equal((await read(root)).status, 404, "a listed address without Google's domain claim is not an admin");
  await db.query("update users set hosted_domain = $1 where id = $2", [ADMIN.split("@")[1], admin.id]);
  const [doc] = await list(root);
  assert.deepEqual([doc.aclStatus, doc.aclNote], ["unreadable", "Group unknown"]);
  for (const name of ["alice", "bob", "ivy"]) assert.equal((await read(tokens[name])).status, 404, name);
});

test("public files reach real accounts, never demo personas", async () => {
  await db.query("update document_acl set principal = 'anyone' where document_id = $1", [secret.id]);
  assert.equal((await read(tokens.alice)).status, 200);
  assert.equal((await read(tokens.ivy)).status, 404);
});

test("a persona can't upload or reach an admin route, even when its email is listed as admin", async () => {
  const form = new FormData();
  form.append("file", new Blob(["hello"]), "note.txt");
  assert.equal((await app.call("/documents", { method: "POST", token: tokens.ivy, form })).status, 403);
  const adminRoutes = [
    ["GET", "/sources"],
    ["POST", "/sources/drive"],
    ["POST", "/sources/slack"],
    ["POST", `/sources/${source.id}/sync`],
    ["DELETE", `/sources/${source.id}`],
    ["POST", `/conflicts/${randomUUID()}/status`],
  ];
  for (const [method, path] of adminRoutes) {
    const as = (token) => app.call(path, { method, token, json: method === "POST" ? {} : undefined });
    assert.equal((await as(undefined)).status, 401, `signed out ${method} ${path}`);
    for (const name of ["ivy", "alice"]) {
      const { status, body } = await as(tokens[name]);
      assert.deepEqual([status, Object.keys(body)], [403, ["error"]], `${name} ${method} ${path}`);
    }
  }
  assert.equal((await db.query("select 1 from sources where id = $1", [source.id])).rows.length, 1);
});
