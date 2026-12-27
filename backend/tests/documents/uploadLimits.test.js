import assert from "node:assert/strict";
import { request } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import express from "express";
import {
  ALL_UPLOADS_MAX_PASSAGES,
  UPLOAD_MAX_BYTES,
  UPLOAD_MAX_PASSAGES,
  UPLOADS_WAITING,
  USER_MAX_PASSAGES,
} from "../../src/documents/limits.js";
import { receiveFile } from "../../src/documents/receiveFile.js";
import { uploadSourceId } from "../../src/documents/uploads.js";
import { startApp } from "../auth/app.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testCtx } from "../helpers/fakes.js";
import { addDocument, addSource, addUser } from "../helpers/seed.js";

const BOUNDARY = "x";
const PART_HEAD = `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\n`;
const PART_END = `\r\n--${BOUNDARY}--\r\n`;
const MULTIPART = { "content-type": `multipart/form-data; boundary=${BOUNDARY}` };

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

const tokenFor = async (name) => app.tokenFor(await addUser(db, { email: `${name}@x.com` }));
const upload = (token, name, content) => {
  const form = new FormData();
  form.append("file", new Blob([content]), name);
  return app.call("/documents", { method: "POST", token, form });
};
const count = async (table) => (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(condition) {
  while (!condition()) await wait(10);
}

/** Uploads stop while being saved, until `open` is called. `active` lists how many were being saved at each start. */
function holdSaving(t) {
  const { embedTexts } = ctx.embedder;
  const gate = Promise.withResolvers();
  const seen = { now: 0, active: [], open: gate.resolve };
  ctx.embedder.embedTexts = async (texts) => {
    seen.now += 1;
    seen.active.push(seen.now);
    await gate.promise;
    seen.now -= 1;
    return embedTexts(texts);
  };
  t.after(gate.resolve);
  return seen;
}

/** An upload written by hand, so a test can see whether the server is reading it. */
function rawUpload(token, headers = {}) {
  const url = new URL(`${app.base}/documents`);
  const req = request(url, { method: "POST", headers: { ...MULTIPART, authorization: `Bearer ${token}`, ...headers } });
  const status = new Promise((resolve, reject) => {
    req.once("response", (res) => resolve(res.resume().statusCode));
    req.once("error", reject);
  });
  status.catch(() => {}); // a test that hangs up on purpose never looks at it
  req.write(PART_HEAD);
  return { req, status };
}

/** Has room for the upload queue, plus the one being saved, plus one too many. */
async function crowd(size) {
  return Promise.all(Array.from({ length: size }, (_, i) => tokenFor(`person${i}`)));
}

test("different people's uploads are handled one at a time, and all get through", async (t) => {
  const saving = holdSaving(t);
  const tokens = await crowd(3);
  const uploads = tokens.map((token, i) => upload(token, "a.txt", `Text ${i}.`));
  await until(() => saving.active.length > 0);
  await wait(200);
  assert.deepEqual(saving.active, [1]);
  saving.open();
  assert.deepEqual((await Promise.all(uploads)).map(({ status }) => status), [201, 201, 201]);
  assert.deepEqual(saving.active, [1, 1, 1]);
});

test("when the queue is full the next person is told to try again", async (t) => {
  const saving = holdSaving(t);
  const [first, late, ...rest] = await crowd(UPLOADS_WAITING + 2);
  const uploads = [upload(first, "a.txt", "First.")];
  await until(() => saving.now === 1);
  uploads.push(...rest.map((token, i) => upload(token, "a.txt", `Text ${i}.`)));
  await wait(300);
  const refused = await upload(late, "a.txt", "Late.");
  assert.deepEqual([refused.status, refused.body.code], [429, "upload_busy"]);
  assert.match(refused.body.error, /other people's files/);
  saving.open();
  assert.ok((await Promise.all(uploads)).every(({ status }) => status === 201));
  assert.equal((await upload(late, "a.txt", "Late.")).status, 201);
});

test("guests take one place in the queue, so an account's file goes before the next guest's", async (t) => {
  const order = [];
  const { embedTexts } = ctx.embedder;
  const saving = holdSaving(t);
  const held = ctx.embedder.embedTexts;
  ctx.embedder.embedTexts = async (texts) => {
    order.push(texts.join(" ").match(/first guest|second guest|account/)[0]);
    return order.length === 1 ? held(texts) : embedTexts(texts);
  };
  const guestAt = async (address, content) => {
    const { token } = (await app.call("/auth/guest", { method: "POST" })).body;
    const form = new FormData();
    form.append("file", new Blob([content]), "a.txt");
    return app.call("/documents", { method: "POST", token, form, headers: { "x-forwarded-for": address } });
  };
  const uploads = [guestAt("203.0.113.1", "From the first guest.")];
  await until(() => saving.now === 1);
  uploads.push(guestAt("203.0.113.2", "From the second guest."));
  await wait(200);
  uploads.push(upload(await tokenFor("ada"), "a.txt", "From an account."));
  await wait(200);
  saving.open();
  assert.deepEqual((await Promise.all(uploads)).map(({ status }) => status), [201, 201, 201]);
  assert.deepEqual(order, ["first guest", "account", "second guest"]);
});

test("a file isn't read into memory while its upload waits", async (t) => {
  const saving = holdSaving(t);
  const [first, second] = await crowd(2);
  const holding = upload(first, "a.txt", "First.");
  await until(() => saving.now === 1);

  const { req, status } = rawUpload(second);
  const file = Buffer.alloc(UPLOAD_MAX_BYTES - 1000, "word ");
  const before = process.memoryUsage().arrayBuffers;
  req.write(file);
  await wait(500);
  const heldMb = (process.memoryUsage().arrayBuffers - before) / 1024 / 1024;
  saving.open();
  assert.equal((await holding).status, 201);
  req.end(PART_END);
  assert.equal(await status, 422); // read only now, and then found to be too long
  assert.ok(heldMb < 1, `the server held ${heldMb.toFixed(1)} MB of a file it couldn't handle yet`);
});

test("someone who leaves the queue gives up their place at once", async (t) => {
  const saving = holdSaving(t);
  const [first, second] = await crowd(2);
  const holding = upload(first, "a.txt", "First.");
  await until(() => saving.now === 1);
  const { req } = rawUpload(second);
  await wait(200);
  req.destroy();
  await wait(200);
  const again = upload(second, "b.txt", "Second try."); // not "your last upload is still being read"
  await wait(200);
  saving.open();
  assert.deepEqual([(await holding).status, (await again).status], [201, 201]);
});

test("a sender who stalls is cut off, so the next upload can start", async (t) => {
  const server = express()
    .post("/", async (req, res) => res.json(await receiveFile(req, res, { timeoutMs: 300 })))
    .use((err, _req, res, _next) => res.status(err.status).json({ error: err.message }))
    .listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const req = request({ port: server.address().port, host: "127.0.0.1", method: "POST", headers: MULTIPART });
  const closed = new Promise((resolve) => req.once("close", resolve));
  req.on("error", () => {}); // the server hangs up on us
  req.write(`${PART_HEAD}only the start`);
  const res = await new Promise((resolve) => req.once("response", resolve));
  assert.equal(res.statusCode, 408);
  assert.match((await res.toArray()).join(""), /took too long/);
  await closed;
});

test("uploads stop when all of them together reach the server's limit", async () => {
  const [ada, bob] = [await tokenFor("ada"), await tokenFor("bob")];
  const mine = (await upload(ada, "mine.txt", "Already here.")).body.document;
  const full = await addDocument(db, { sourceId: await uploadSourceId(ctx), principals: ["user:bob@x.com"], passages: [] });
  const fill = (passages) => db.query("update documents set chunk_count = $2 where id = $1", [full.id, passages]);

  await fill(ALL_UPLOADS_MAX_PASSAGES - 2); // room for one more passage beside the one above
  const tooBig = await upload(bob, "b.md", "# One\n\nText.\n\n# Two\n\nText.");
  assert.deepEqual([tooBig.status, tooBig.body.code], [409, "upload_limit"]);
  assert.match(tooBig.body.error, /no room for that file/);
  assert.equal((await upload(bob, "b.txt", "One passage.")).status, 201);
  assert.equal((await upload(bob, "c.txt", "One more.")).body.code, "upload_limit");

  assert.equal((await upload(ada, "renamed.txt", "Already here.")).status, 201); // replaces, doesn't add
  await app.call(`/documents/${mine.id}`, { method: "DELETE", token: ada });
  assert.equal((await upload(bob, "c.txt", "One more.")).status, 201);
});

test("one person can't take the room that is meant for everyone", async () => {
  assert.ok(USER_MAX_PASSAGES * 5 <= ALL_UPLOADS_MAX_PASSAGES);
  const [ada, bob] = [await tokenFor("ada"), await tokenFor("bob")];
  const { id } = (await upload(ada, "big.txt", "Pretend this is long.")).body.document;
  await db.query("update documents set chunk_count = $2 where id = $1", [id, USER_MAX_PASSAGES - 1]);
  const refused = await upload(ada, "b.md", "# One\n\nText.\n\n# Two\n\nText.");
  assert.deepEqual([refused.status, refused.body.code], [409, "upload_limit"]);
  assert.match(refused.body.error, /Your files take up all the room/);
  assert.equal((await upload(ada, "c.txt", "One passage.")).status, 201);
  assert.equal((await upload(ada, "d.txt", "One more.")).body.code, "upload_limit");
  assert.equal((await upload(bob, "b.txt", "Somebody else's.")).status, 201);
});

test("documents from other sources don't use up the room for uploads", async () => {
  const drive = await addSource(db, { connector: "drive" });
  const doc = await addDocument(db, { sourceId: drive.id, principals: ["anyone"], passages: [] });
  await db.query("update documents set chunk_count = $2 where id = $1", [doc.id, ALL_UPLOADS_MAX_PASSAGES]);
  assert.equal((await upload(await tokenFor("ada"), "a.txt", "Some text.")).status, 201);
});

test("a small file of countless tiny sections is refused", async () => {
  // Little text, but each section costs a vector: 200 KB of these would take 70 MB to store.
  const { status, body } = await upload(await tokenFor("ada"), "a.md", "# a\nb\n".repeat(UPLOAD_MAX_PASSAGES + 1));
  assert.equal(status, 422);
  assert.match(body.error, /too many separate sections/);
  assert.equal(await count("documents"), 0);
});
