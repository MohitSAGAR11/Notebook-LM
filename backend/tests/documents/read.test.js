import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { startApp } from "../auth/app.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testCtx } from "../helpers/fakes.js";
import { addDocument, addSource, addUser } from "../helpers/seed.js";

/** A book has thousands of passages, so a document is read in stretches. */
const AT_ONCE = 200;
const LENGTH = 450;

let db;
let app;
let token;
let book;

before(async () => {
  db = await createTestDb();
});
after(() => db.close());
beforeEach(async (t) => {
  await resetDb(db);
  app = await startApp(testCtx({ db }));
  t.after(() => app.close());
  token = await app.tokenFor(await addUser(db, { email: "ada@x.com" }));
  const source = await addSource(db, { connector: "upload" });
  const passages = Array.from({ length: LENGTH }, (_, i) => `Passage ${i}.`);
  book = await addDocument(db, { sourceId: source.id, principals: ["user:ada@x.com"], passages });
});

const read = async (query = "", as = token) => app.call(`/documents/${book.id}${query}`, { token: as });
const span = ({ body }) => [body.passages[0]?.index, body.passages.at(-1)?.index];
const neighbours = ({ body }) => [body.previous, body.next];

test("a long document comes in stretches, in order and without gaps", async () => {
  const first = await read();
  assert.equal(first.body.document.chunkCount, LENGTH);
  assert.deepEqual(first.body.passages.map((p) => p.index), Array.from({ length: AT_ONCE }, (_, i) => i));
  assert.deepEqual(span(await read(`?from=${AT_ONCE}`)), [200, 399]);
  assert.deepEqual(span(await read("?from=400")), [400, 449]);
  assert.deepEqual((await read("?from=450")).body.passages, []);
});

test("every stretch says where the ones before and after it start", async () => {
  assert.deepEqual(neighbours(await read()), [null, 200]);
  assert.deepEqual(neighbours(await read("?from=200")), [0, 400]);
  assert.deepEqual(neighbours(await read("?from=400")), [200, null]);
  assert.deepEqual(neighbours(await read("?from=50")), [0, 250]);
  assert.deepEqual(neighbours(await read("?from=450")), [null, null]);
});

test("a source link opens its passage with a little of what comes before", async () => {
  const at = async (index) => span(await read(`?passage=${book.chunks[index].id}`));
  assert.deepEqual(await at(300), [280, 449]);
  assert.deepEqual(await at(5), [0, 199]);
  assert.deepEqual(await at(449), [429, 449]);
});

test("a link to a passage that is gone, or is no passage, opens the document at its start", async () => {
  const source = await addSource(db, { connector: "drive" });
  const other = await addDocument(db, { sourceId: source.id, principals: ["user:bob@x.com"], passages: ["Bob's."] });
  for (const passage of [randomUUID(), other.chunks[0].id, "not-an-id"]) {
    const { status, body } = await read(`?passage=${passage}`);
    assert.deepEqual([status, body.passages[0].index, body.passages.length], [200, 0, AT_ONCE], passage);
  }
});

test("an odd start is refused, and a hidden document stays a 404 wherever one starts", async () => {
  for (const from of ["-1", "1.5", "x", "99999999999"]) assert.equal((await read(`?from=${from}`)).status, 400, from);
  const bob = await app.tokenFor(await addUser(db, { email: "bob@x.com" }));
  for (const query of ["", "?from=10", `?passage=${book.chunks[3].id}`]) assert.equal((await read(query, bob)).status, 404);
});
