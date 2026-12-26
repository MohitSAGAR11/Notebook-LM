import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import express from "express";
import { conflictRoutes } from "../../src/routes/conflicts.js";
import { qualityRoutes } from "../../src/routes/quality.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testCtx } from "../helpers/fakes.js";
import { addDocument, addSource, addUser } from "../helpers/seed.js";

let db;
let server;
let base;
let caller; // who the next request comes from

before(async () => {
  db = await createTestDb();
  const ctx = testCtx({ db });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = caller.user;
    req.principals = caller.principals;
    next();
  });
  app.use("/api", conflictRoutes(ctx), qualityRoutes(ctx));
  app.use((err, _req, res, _next) => res.status(err.status ?? 500).json({ error: err.message }));
  await new Promise((resolve) => (server = app.listen(0, "127.0.0.1", resolve)));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await db.close();
});

let conflictId;
let admin;
beforeEach(async () => {
  await resetDb(db);
  const source = await addSource(db);
  const add = (title) => addDocument(db, { sourceId: source.id, title, principals: ["user:ana@x.com"], passages: [title] });
  const [a, b] = [await add("One"), await add("Two")];
  const { rows } = await db.query(
    `insert into conflicts (chunk_a, chunk_b, document_a, document_b, summary, stage)
     values ($1, $2, $3, $4, 'They disagree.', 'candidate') returning id`,
    [a.chunks[0].id, b.chunks[0].id, a.id, b.id],
  );
  conflictId = rows[0].id;
  admin = await addUser(db, { email: "ana@x.com" });
});

const signedOut = { user: null, principals: [] };
const person = () => ({ user: { id: admin.id, isDemo: false, isAdmin: false }, principals: ["user:ana@x.com"] });
const boss = () => ({ user: { id: admin.id, isDemo: false, isAdmin: true }, principals: ["user:ana@x.com", "admin"] });
const decide = (id, body) =>
  fetch(`${base}/conflicts/${id}/status`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

test("signed-out visitors get nothing from any of these routes", async () => {
  caller = signedOut;
  for (const path of ["conflicts", "quality", "gaps"]) {
    assert.equal((await fetch(`${base}/${path}`)).status, 401, path);
  }
  assert.equal((await decide(conflictId, { status: "resolved" })).status, 401);
});

test("only an admin can decide a conflict", async () => {
  caller = person();
  assert.equal((await decide(conflictId, { status: "resolved" })).status, 403);
  assert.equal((await db.query("select status from conflicts")).rows[0].status, "open");
  caller = boss();
  const response = await decide(conflictId, { status: "resolved" });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).conflict.status, "resolved");
});

test("an unknown status is a 400 and an unknown conflict a 404", async () => {
  caller = boss();
  assert.equal((await decide(conflictId, { status: "deleted" })).status, 400);
  assert.equal((await decide("nope", { status: "open" })).status, 404);
});

test("an unconfirmed finding reaches admins, and everyone else once it is confirmed", async () => {
  const listed = async (reader) => {
    caller = reader;
    return (await (await fetch(`${base}/conflicts`)).json()).conflicts.map((c) => c.id);
  };
  assert.deepEqual(await listed(person()), []);
  assert.deepEqual(await listed(boss()), [conflictId]);
  await db.query("update conflicts set stage = 'confirmed'");
  assert.deepEqual(await listed(person()), [conflictId]);
});

test("the lists have the agreed envelope", async () => {
  caller = person();
  const get = async (path) => (await fetch(`${base}/${path}`)).json();
  assert.deepEqual(await get("conflicts"), { conflicts: [] });
  assert.deepEqual(Object.keys(await get("quality")).sort(), ["conflicts", "generatedAt", "leak", "versions"]);
  assert.deepEqual(await get("gaps"), { gaps: [], isSample: false });
});
