import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { EASY_PASSAGES, EMBED_HERE_MAX, UPLOAD_MAX_PASSAGES, UPLOADS_PER_USER } from "../../src/documents/limits.js";
import { storeUpload, uploadSourceId } from "../../src/documents/uploads.js";
import { startApp } from "../auth/app.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testCtx } from "../helpers/fakes.js";
import { addDocument, addSource, addUser } from "../helpers/seed.js";
import { checkOf, parsedFile, sendFile } from "../helpers/upload.js";

let db;
let ctx;
let app;
let ada;
let token;

before(async () => {
  db = await createTestDb();
});
after(() => db.close());
beforeEach(async (t) => {
  await resetDb(db);
  ctx = testCtx({ db });
  app = await startApp(ctx); // fresh limits and counters each time
  t.after(() => app.close());
  ada = await addUser(db, { email: "ada@x.com" });
  token = await app.tokenFor(ada);
});

const upload = (name, content, as = token, options) => sendFile(app, as, name, content, options);
const NEW = Object.freeze({ name: "book.pdf", passages: 1, room: 1, contentHash: "0".repeat(64) });
const check = (json, as = token) => app.call("/documents/check", { method: "POST", token: as, json: { ...NEW, ...json } });
const count = async (table) => (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n;
const parts = (amount) => Array.from({ length: amount }, (_, i) => `# Part ${i}\n\nShelf ${i} holds item${i}.`).join("\n\n");

/** Fills someone's quota without going through the slow path. */
async function addUploads(email, amount) {
  const sourceId = await uploadSourceId(ctx);
  for (let i = 0; i < amount; i += 1) {
    const doc = await addDocument(db, { sourceId, title: `f${i}`, principals: [`user:${email}`], passages: [] });
    await db.query("update documents set owner_email = $2 where id = $1", [doc.id, email]);
  }
}

test("an upload is readable at once, by its owner and nobody else", async () => {
  const { status, body } = await upload("Leave policy.md", "# Leave\n\nEveryone gets 25 days.");
  assert.equal(status, 201);
  const { id, updatedAt, ...rest } = body.document;
  assert.ok(id && updatedAt);
  assert.deepEqual(rest, {
    title: "Leave policy.md",
    url: null,
    connector: "upload",
    kind: "file",
    sourceName: "Uploads",
    chunkCount: 1,
    access: [{ principal: "user:ada@x.com", label: "Only you" }],
    aclStatus: "ok",
    aclNote: null,
    isMine: true,
  });
  const { passages } = (await app.call(`/documents/${id}`, { token })).body;
  assert.deepEqual([passages[0].heading, passages[0].text], ["Leave", "Everyone gets 25 days."]);

  const bob = await app.tokenFor(await addUser(db, { email: "bob@x.com" }));
  assert.deepEqual((await app.call("/documents", { token: bob })).body.documents, []);
  assert.equal((await app.call(`/documents/${id}`, { token: bob })).status, 404);
  assert.deepEqual((await db.query("select principal from document_acl")).rows, [{ principal: "user:ada@x.com" }]);
});

test("a long file is stored with the vectors that came with it, in order, and is found by them", async () => {
  const amount = 450; // more than one round of inserting
  const { status, body } = await upload("Shelves.md", parts(amount), token, { withVectors: true });
  assert.deepEqual([status, body.document.chunkCount], [201, amount]);
  assert.ok(ctx.embedder.calls.texts <= 2, `the server made ${ctx.embedder.calls.texts} vectors itself`);

  const { rows } = await db.query("select heading, text from chunks order by chunk_index");
  assert.deepEqual([rows.length, rows[0].heading, rows.at(-1).text], [amount, "Part 0", "Shelf 449 holds item449."]);
  const { body: reply } = await app.call("/chat", { method: "POST", token, json: { question: "Which shelf holds item321?" } });
  assert.match(reply.citations[0].text, /Shelf 321 holds item321/);
});

test("the site learns beforehand who makes the vectors", async () => {
  const answers = [EASY_PASSAGES, EASY_PASSAGES + 1, EMBED_HERE_MAX, EMBED_HERE_MAX + 1, UPLOAD_MAX_PASSAGES];
  const got = [];
  for (const passages of answers) got.push((await check({ passages })).body.vectors);
  assert.deepEqual(got, ["skip", "wanted", "wanted", "required", "required"]);
});

test("the site learns beforehand that a file won't be accepted", async () => {
  const tooLong = await check({ passages: UPLOAD_MAX_PASSAGES + 1 });
  assert.deepEqual([tooLong.status, tooLong.body.code], [422, "too_much_text"]);
  assert.match(tooLong.body.error, /about 5,000 pages/);
  const wrongType = await check({ name: "tool.pdf\u202E.exe" });
  assert.deepEqual([wrongType.status, wrongType.body.code], [400, "unsupported_type"]);
  for (const odd of [{ passages: 0 }, { room: 0 }, { contentHash: "x" }, { name: "" }]) {
    assert.equal((await check(odd)).status, 400);
  }
  await addUploads("ada@x.com", UPLOADS_PER_USER);
  const full = await check({});
  assert.deepEqual([full.status, full.body.code], [409, "upload_limit"]);
  assert.equal((await check({}, null)).status, 401);
});

test("a long file that is here already isn't prepared again, and takes no more room", async () => {
  const long = parts(EMBED_HERE_MAX + 1);
  assert.equal((await check(checkOf("book.md", long))).body.vectors, "required");
  const first = await upload("book.md", long, token, { withVectors: true });
  assert.equal(first.status, 201);
  await addUploads("ada@x.com", UPLOADS_PER_USER - 1);

  assert.deepEqual((await check(checkOf("renamed.md", long))).body, { vectors: "skip" });
  const again = await upload("renamed.md", long);
  assert.deepEqual([again.status, again.body.document.id], [201, first.body.document.id]);
  assert.equal(again.body.document.title, "renamed.md");

  const bob = await app.tokenFor(await addUser(db, { email: "bob@x.com" }));
  assert.equal((await check(checkOf("book.md", long), bob)).body.vectors, "required"); // Ada's copy stays her secret
});

test("a long file without vectors is refused when it would keep the server busy for too long", async () => {
  const refused = await upload("long.md", parts(EMBED_HERE_MAX + 1));
  assert.deepEqual([refused.status, refused.body.code], [422, "vectors_missing"]);
  assert.equal(ctx.embedder.calls.texts, 0);
  assert.equal(await count("documents"), 0);
});

test("deleting a long file while it is sent again doesn't leave its vectors to the server", async () => {
  const long = parts(EMBED_HERE_MAX + 1);
  assert.equal((await upload("book.md", long, token, { withVectors: true })).status, 201);
  ctx.embedder.calls.texts = 0;
  const { tx } = db;
  const deletedMeanwhile = { ...db, tx: async (work) => (await db.query("delete from documents"), tx(work)) };
  const sending = storeUpload({ ...ctx, db: deletedMeanwhile }, { user: ada, file: await parsedFile("book.md", long) });
  await assert.rejects(sending, { code: "vectors_missing" });
  assert.equal(ctx.embedder.calls.texts, 0);
});

test("the owner can delete an upload, and its passages go too", async () => {
  const { id } = (await upload("a.txt", "Some text.")).body.document;
  const bob = await app.tokenFor(await addUser(db, { email: "bob@x.com" }));
  assert.equal((await app.call(`/documents/${id}`, { method: "DELETE", token: bob })).status, 404);
  assert.equal((await app.call(`/documents/${id}`, { method: "DELETE", token })).status, 204);
  assert.equal((await app.call(`/documents/${id}`, { method: "DELETE", token })).status, 404);
  assert.deepEqual([await count("documents"), await count("chunks"), await count("document_acl")], [0, 0, 0]);
});

test("someone an upload is shared with can read it but not delete it", async () => {
  const { id } = (await upload("a.txt", "Some text.")).body.document;
  const bob = await app.tokenFor(await addUser(db, { email: "bob@x.com" }));
  await db.query("insert into document_acl values ($1, 'user:bob@x.com')", [id]);
  const { document } = (await app.call(`/documents/${id}`, { token: bob })).body;
  assert.deepEqual([document.isMine, document.access.map((entry) => entry.label)], [false, ["You"]]);
  assert.equal((await app.call(`/documents/${id}`, { method: "DELETE", token: bob })).status, 403);
  assert.equal(await count("documents"), 1);
});

test("a file that came from Drive can't be deleted here, even by its owner", async () => {
  const drive = await addSource(db, { connector: "drive" });
  const doc = await addDocument(db, { sourceId: drive.id, principals: ["user:ada@x.com"], passages: ["x"] });
  await db.query("update documents set owner_email = 'ada@x.com' where id = $1", [doc.id]);
  assert.equal((await app.call(`/documents/${doc.id}`, { method: "DELETE", token })).status, 403);
  assert.equal(await count("documents"), 1);
});

test("the same text sent twice is one document; two people's copies stay separate", async () => {
  const first = await upload("a.txt", "Same words.");
  const again = await upload("renamed.txt", "Same words.");
  assert.equal(again.body.document.id, first.body.document.id);
  assert.equal(again.body.document.title, "renamed.txt");

  const bob = await app.tokenFor(await addUser(db, { email: "bob@x.com" }));
  const other = await upload("a.txt", "Same words.", bob);
  assert.notEqual(other.body.document.id, first.body.document.id);
  assert.deepEqual(other.body.document.access.map((entry) => entry.label), ["Only you"]);
  assert.equal(await count("documents"), 2);
});

test("file names are cleaned, and non-English ones survive", async () => {
  assert.equal((await upload("休暇規程.txt", "a")).body.document.title, "休暇規程.txt");
  assert.equal((await upload("..\\..\\plan\u202E.txt", "b")).body.document.title, "plan.txt");
});

test("the file limit holds, frees up after a delete, and ignores other people's files", async () => {
  await addUploads("bob@x.com", 3);
  await addUploads("ada@x.com", UPLOADS_PER_USER - 1);
  const last = await upload("last.txt", "The last one.");
  assert.equal(last.status, 201);

  const over = await upload("over.txt", "One too many.");
  assert.deepEqual([over.status, over.body.code], [409, "upload_limit"]);
  assert.equal((await upload("last.txt", "The last one.")).status, 201); // replaces, doesn't add
  await app.call(`/documents/${last.body.document.id}`, { method: "DELETE", token });
  assert.equal((await upload("over.txt", "One too many.")).status, 201);
});

test("parallel uploads can't slip past the file limit", async () => {
  await addUploads("ada@x.com", UPLOADS_PER_USER - 1);
  const results = await Promise.all(["a", "b", "c", "d"].map((name) => upload(`${name}.txt`, `text ${name}`)));
  assert.ok(results.some((result) => result.status === 201));
  assert.ok(results.every((result) => [201, 409, 429].includes(result.status)));
  assert.equal(await count("documents"), UPLOADS_PER_USER);
  assert.notEqual((await upload("e.txt", "text e")).status, 429); // the lock is released after failures too
});

test("a failed save leaves nothing behind and doesn't block the next upload", async (t) => {
  t.mock.method(console, "error", () => {});
  const embedTexts = ctx.embedder.embedTexts;
  ctx.embedder.embedTexts = async () => {
    throw new Error("model crashed at C:/secret/path");
  };
  const failed = await upload("a.txt", "text");
  assert.equal(failed.status, 500);
  assert.ok(!failed.body.error.includes("secret"));
  assert.equal(await count("documents"), 0);
  ctx.embedder.embedTexts = embedTexts;
  assert.equal((await upload("a.txt", "text")).status, 201);
});

test("signed-out people and personas are refused before the file is read", async () => {
  const persona = await app.tokenFor(await addUser(db, { email: "ivy@demo.example", personaKey: "intern" }));
  assert.equal((await upload("a.txt", "x", null)).status, 401);
  assert.equal((await upload("a.txt", "x", persona)).status, 403);
  assert.equal((await check({}, persona)).status, 403);
  assert.equal(await count("sources"), 0);
});

test("uploads are limited per person", async () => {
  const statuses = [];
  for (let i = 0; i < 31; i += 1) statuses.push((await upload("a.exe", "x")).status);
  assert.deepEqual([statuses[29], statuses[30]], [400, 429]);
  const bob = await app.tokenFor(await addUser(db, { email: "bob@x.com" }));
  assert.equal((await upload("a.exe", "x", bob)).status, 400);
});

test("everyone's first upload at once still makes one shared source", async () => {
  const ids = await Promise.all(Array.from({ length: 10 }, () => uploadSourceId(ctx)));
  assert.equal(new Set(ids).size, 1);
  assert.equal(await count("sources"), 1);
});

test("the grant given to ingestion is the owner alone", async () => {
  const asked = [];
  const ingest = async (_ctx, input) => {
    asked.push(input);
    const doc = await addDocument(db, { sourceId: input.sourceId, principals: input.access.principals, passages: [] });
    return { documentId: doc.id };
  };
  const chunks = [{ heading: null, page: 1, text: "hello", hash: "h" }];
  const file = { name: "a.pdf", bytes: 5, chunks, vectors: null };
  await storeUpload(ctx, { user: { id: ada.id, email: ada.email }, file }, { ingest });
  assert.deepEqual(asked[0].access, { principals: ["user:ada@x.com"], status: "ok", note: null });
  assert.equal(asked[0].mimeType, "application/pdf");
  assert.equal(asked[0].ownerEmail, "ada@x.com");
});
