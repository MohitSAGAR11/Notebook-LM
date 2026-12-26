import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { UPLOAD_MAX_BYTES, UPLOAD_MAX_CHARACTERS, UPLOADS_PER_USER } from "../../src/documents/limits.js";
import { uploadDocument, uploadSourceId } from "../../src/documents/uploads.js";
import { startApp } from "../auth/app.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testCtx } from "../helpers/fakes.js";
import { addDocument, addSource, addUser } from "../helpers/seed.js";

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

const fileForm = (...files) => {
  const form = new FormData();
  for (const [name, content] of files) form.append("file", new Blob([content]), name);
  return form;
};
const upload = (name, content, as = token) =>
  app.call("/documents", { method: "POST", token: as, form: fileForm([name, content]) });
const count = async (table) => (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n;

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

test("the same file sent twice is one document; two people's copies stay separate", async () => {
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

test("unusable files are refused with a readable reason and store nothing", async () => {
  const cases = {
    type: [await upload("tool.exe", "MZ"), 400],
    disguised: [await upload("tool.pdf\u202E.exe", "MZ"), 400],
    empty: [await upload("a.txt", ""), 400],
    blank: [await upload("a.txt", " \n "), 400],
    binary: [await upload("a.txt", new Uint8Array([1, 0, 2, 0])), 400],
    brokenPdf: [await upload("a.pdf", "not a pdf"), 400],
    tooLarge: [await upload("a.txt", new Uint8Array(UPLOAD_MAX_BYTES + 1)), 413],
    tooMuchText: [await upload("a.txt", "word ".repeat(UPLOAD_MAX_CHARACTERS / 5 + 1)), 400],
    twoFiles: [
      await app.call("/documents", { method: "POST", token, form: fileForm(["a.txt", "a"], ["b.txt", "b"]) }),
      400,
    ],
    noFile: [await app.call("/documents", { method: "POST", token, json: {} }), 400],
    malformed: [
      await app.call("/documents", {
        method: "POST",
        token,
        form: "--x\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.txt\"\r\n\r\ncut off",
        headers: { "content-type": "multipart/form-data; boundary=x" },
      }),
      400,
    ],
  };
  for (const [name, [{ status, body }, expected]] of Object.entries(cases)) {
    assert.equal(status, expected, `${name}: ${JSON.stringify(body)}`);
    assert.match(body.error, /[a-z]/i, name);
  }
  assert.equal(await count("documents"), 0);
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
  assert.equal((await upload("a.exe", "x", null)).status, 401);
  assert.equal((await upload("a.exe", "x", persona)).status, 403);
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
  const extract = async () => [{ heading: null, page: 1, text: "hello" }];
  const ingest = async (_ctx, input) => {
    asked.push(input);
    const doc = await addDocument(db, { sourceId: input.sourceId, principals: input.access.principals, passages: [] });
    return { documentId: doc.id };
  };
  const file = { name: "a.pdf", buffer: Buffer.from("bytes") };
  await uploadDocument(ctx, { user: { id: ada.id, email: ada.email }, file }, { extract, ingest });
  assert.deepEqual(asked[0].access, { principals: ["user:ada@x.com"], status: "ok", note: null });
  assert.equal(asked[0].mimeType, "application/pdf");
  assert.equal(asked[0].ownerEmail, "ada@x.com");
});
