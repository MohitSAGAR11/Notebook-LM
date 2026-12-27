import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { UPLOAD_MAX_BYTES, UPLOAD_MAX_PASSAGES } from "../../src/documents/limits.js";
import { createUploadParser } from "../../src/documents/parseUpload.js";
import { VECTOR_LENGTH } from "../../src/shared/searchModel.js";
import { packUpload } from "../../src/shared/uploadFormat.js";
import { startApp } from "../auth/app.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testCtx } from "../helpers/fakes.js";
import { addUser } from "../helpers/seed.js";
import { BINARY, packed, passagesOf, vectorsOf } from "../helpers/upload.js";

/** The server can't trust what a browser made of a file: anyone can write these bytes by hand. */
let db;
let ctx;
let app;
let token;

before(async () => {
  db = await createTestDb();
});
after(() => db.close());
beforeEach(async (t) => {
  await resetDb(db);
  ctx = testCtx({ db });
  app = await startApp(ctx);
  t.after(() => app.close());
  token = await app.tokenFor(await addUser(db, { email: "ada@x.com" }));
});

const post = (form, headers = BINARY) => app.call("/documents", { method: "POST", token, form, headers });
const stored = async () => (await db.query("select count(*)::int as n from documents")).rows[0].n;
const passages = passagesOf("a.md", "# One\n\nFirst words.\n\n# Two\n\nSecond words.");
const raw = (upload, vectors) => new Blob(packUpload(upload, vectors));
const row = [null, 1, "Some text."];

async function assertRefused(cases) {
  for (const [name, [body, status, code]] of Object.entries(cases)) {
    const result = await post(body);
    assert.deepEqual([result.status, result.body.code], [status, code], `${name}: ${JSON.stringify(result.body)}`);
    assert.match(result.body.error, /[a-z]{3}/i, name);
  }
  assert.equal(await stored(), 0);
}

test("a body that isn't an upload is refused and stores nothing", async () => {
  await assertRefused({
    empty: [new Blob([]), 400, "invalid_input"],
    noise: [new Blob(["hello, this is no upload"]), 400, "invalid_input"],
    "cut off": [packed({ passages, vectors: vectorsOf(passages) }).slice(0, -3), 400, "invalid_input"],
    "no passages": [raw({ name: "a.txt", bytes: 1, passages: [] }), 400, "invalid_input"],
    "nothing about the file": [new Blob([Uint8Array.of(4, 0, 0, 0), "[1] "]), 400, "invalid_input"],
    "more passages than allowed": [raw({ name: "a.txt", bytes: 1, passages: Array(UPLOAD_MAX_PASSAGES + 1).fill(row) }), 400, "invalid_input"],
    "an unknown field": [raw({ name: "a.txt", bytes: 1, passages: [row], ownerEmail: "eve@x.com" }), 400, "invalid_input"],
    "no name": [raw({ name: "", bytes: 1, passages: [row] }), 400, "invalid_input"],
    "another file type": [packed({ name: "tool.pdf\u202E.exe", passages }), 400, "unsupported_type"],
    "an impossible size": [packed({ bytes: UPLOAD_MAX_BYTES + 1, passages }), 400, "invalid_input"],
  });
});

test("passages the site would never make are refused", async () => {
  const one = (text, heading = null, page = null) => packed({ passages: [{ heading, page, text }] });
  await assertRefused({
    "too long": [one("x".repeat(1001)), 400, "invalid_input"],
    empty: [one(""), 400, "invalid_input"],
    "only spaces": [one(" \n "), 400, "invalid_input"],
    "a NUL, which Postgres can't store": [one("a\u0000b"), 400, "invalid_input"],
    "a NUL in the heading": [one("text", "a\u0000b"), 400, "invalid_input"],
    "a heading like a chapter": [one("text", "h".repeat(2000)), 400, "invalid_input"],
    "page zero": [one("text", null, 0), 400, "invalid_input"],
    "half a page": [one("text", null, 1.5), 400, "invalid_input"],
  });
});

test("half a character, as a careless cut leaves behind, does no harm", async () => {
  const { status, body } = await post(packed({ passages: [{ text: "A turtle: \ud83d" }] }));
  assert.equal(status, 201);
  const { passages: read } = (await app.call(`/documents/${body.document.id}`, { token })).body;
  assert.equal(read[0].text, "A turtle: \ufffd");
});

test("vectors that would break the search are refused", async () => {
  const good = vectorsOf(passages);
  const spoiled = (change) => {
    const copy = Float32Array.from(good);
    change(copy);
    return packed({ passages, vectors: copy });
  };
  await assertRefused({
    "one short": [packed({ passages, vectors: good.slice(0, VECTOR_LENGTH) }), 400, "invalid_input"],
    "one too many": [packed({ passages, vectors: Float32Array.from([...good, ...good.slice(0, VECTOR_LENGTH)]) }), 400, "invalid_input"],
    "not a number": [spoiled((v) => (v[5] = NaN)), 400, "invalid_input"],
    infinite: [spoiled((v) => (v[5] = Infinity)), 400, "invalid_input"],
    "all zeros": [spoiled((v) => v.fill(0, VECTOR_LENGTH)), 400, "invalid_input"],
    "too large": [spoiled((v) => v.forEach((x, i) => (v[i] = x * 3))), 400, "invalid_input"],
  });
});

test("vectors that don't belong to the text are noticed", async () => {
  const swapped = vectorsOf(passagesOf("b.md", "# Three\n\nOther things.\n\n# Four\n\nMore things."));
  const { status, body } = await post(packed({ passages, vectors: swapped }));
  assert.deepEqual([status, body.code], [422, "vectors_wrong"]);
  assert.equal(await stored(), 0);
  assert.equal((await post(packed({ passages, vectors: vectorsOf(passages) }))).status, 201);
});

test("a long upload is checked in small steps, so other people's requests get through meanwhile", async () => {
  const many = Array.from({ length: 3000 }, (_, i) => ({ heading: null, text: `Passage ${i}.` }));
  const parser = createUploadParser(); // reading the text is split up by how it arrives, and then come the vectors
  parser.add(new Uint8Array(await packed({ passages: many, vectors: vectorsOf(many) }).arrayBuffer()));
  let turns = 0;
  let isDone = false;
  const takeTurn = () => {
    turns += 1;
    if (!isDone) setImmediate(takeTurn);
  };
  setImmediate(takeTurn);
  const { chunks, vectors } = await parser.end();
  isDone = true;
  assert.deepEqual([chunks.length, vectors.size], [3000, 3000]);
  assert.ok(turns >= 5, `others got ${turns} turns`);
});

test("a page that was open before the server changed is told to reload", async () => {
  const form = new FormData();
  form.append("file", new Blob(["Some text."]), "a.txt");
  const { status, body } = await post(form, {});
  assert.deepEqual([status, body.code], [410, "page_outdated"]);
  assert.match(body.error, /Reload/);
});
