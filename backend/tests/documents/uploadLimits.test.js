import assert from "node:assert/strict";
import { request } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import express from "express";
import { ALL_UPLOADS_MAX_PASSAGES, UPLOADS_WAITING, USER_MAX_PASSAGES } from "../../src/documents/limits.js";
import { receiveBody } from "../../src/documents/receiveBody.js";
import { uploadSourceId } from "../../src/documents/uploads.js";
import { badRequest } from "../../src/lib/errors.js";
import { startApp } from "../auth/app.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testCtx } from "../helpers/fakes.js";
import { addDocument, addSource, addUser } from "../helpers/seed.js";
import { BINARY, checkOf, sendFile } from "../helpers/upload.js";

const MEGABYTE = 1024 * 1024;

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
const upload = (token, name, content, options) => sendFile(app, token, name, content, options);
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
function rawUpload(token) {
  const headers = { ...BINARY, authorization: `Bearer ${token}` };
  const req = request(new URL(`${app.base}/documents`), { method: "POST", headers });
  const status = new Promise((resolve, reject) => {
    req.once("response", (res) => resolve(res.resume().statusCode));
    req.once("error", reject);
  });
  status.catch(() => {}); // a test that hangs up on purpose never looks at it
  req.write("the start");
  return { req, status };
}

/** Has room for the upload queue, plus the one being saved, plus one too many. */
async function crowd(size) {
  return Promise.all(Array.from({ length: size }, (_, i) => tokenFor(`person${i}`)));
}

/** A server that only receives, and says what. */
async function startReceiver(t, limits) {
  const server = express()
    .post("/", async (req, res) => {
      const pieces = [];
      const onPiece = (piece) => {
        if (piece.includes("nonsense")) throw badRequest("No nonsense here.");
        pieces.push(piece);
      };
      await receiveBody(req, res, { lingerMs: 100, onPiece, ...limits });
      res.json(Buffer.concat(pieces).toString());
    })
    .use((err, _req, res, _next) => res.status(err.status).json({ error: err.message, code: err.code }))
    .listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  return (headers = {}) => request({ port: server.address().port, host: "127.0.0.1", method: "POST", headers });
}

async function answerTo(req) {
  const res = await new Promise((resolve) => req.once("response", resolve));
  return { status: res.statusCode, body: JSON.parse((await res.toArray()).join("")) };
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
    return upload(token, "a.txt", content, { headers: { "x-forwarded-for": address } });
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
  const file = Buffer.alloc(20 * MEGABYTE, "word ");
  const before = process.memoryUsage().arrayBuffers;
  req.write(file);
  await wait(500);
  const heldMb = (process.memoryUsage().arrayBuffers - before) / MEGABYTE;
  saving.open();
  assert.equal((await holding).status, 201);
  req.end();
  assert.equal(await status, 400); // read only now, and then found to be no upload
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

test("a body arrives whole, whether or not its length is known beforehand", async (t) => {
  const open = await startReceiver(t, { maxBytes: 100, timeoutMs: 5000 });
  for (const headers of [{ "content-length": 10 }, {}]) {
    const req = open(headers);
    req.write("first");
    await wait(50);
    req.end(" last");
    assert.deepEqual(await answerTo(req), { status: 200, body: "first last" });
  }
});

test("a body that is too large is refused, at once when it says so itself", async (t) => {
  const open = await startReceiver(t, { maxBytes: 100, timeoutMs: 5000 });
  const honest = open({ "content-length": 101 });
  honest.on("error", () => {}); // the server hangs up on us
  honest.write("only the start");
  const { status, body } = await answerTo(honest);
  assert.deepEqual([status, body.code], [413, "file_too_large"]);

  const endless = open();
  endless.on("error", () => {});
  endless.write("x".repeat(101));
  assert.equal((await answerTo(endless)).status, 413);
});

test("a body that turns out to be nonsense is refused at once, and the sender gets to hear it", async (t) => {
  const open = await startReceiver(t, { maxBytes: 100 * MEGABYTE, timeoutMs: 5000 });
  const req = open();
  const closed = new Promise((resolve) => req.once("close", resolve));
  req.on("error", () => {}); // the server hangs up on us in the end
  const answer = answerTo(req);
  req.write("nonsense");
  await wait(20);
  req.write(Buffer.alloc(3 * MEGABYTE)); // still sending when the server has made up its mind
  assert.deepEqual(await answer, { status: 400, body: { error: "No nonsense here." } });
  await closed;
});

test("a sender who stalls is cut off, so the next upload can start", async (t) => {
  const open = await startReceiver(t, { maxBytes: 100, timeoutMs: 300 });
  const req = open({ "content-length": 100 });
  const closed = new Promise((resolve) => req.once("close", resolve));
  req.on("error", () => {}); // the server hangs up on us
  req.write("only the start");
  const { status, body } = await answerTo(req);
  assert.equal(status, 408);
  assert.match(body.error, /took too long/);
  await closed;
});

test("a sender who goes quiet is cut off long before the time is up, and a slow one isn't", async (t) => {
  const open = await startReceiver(t, { maxBytes: 100, timeoutMs: 60_000, idleMs: 300 });
  const quiet = open({ "content-length": 100 });
  quiet.on("error", () => {}); // the server hangs up on us
  quiet.write("only the start");
  assert.equal((await answerTo(quiet)).status, 408);

  const slow = open({ "content-length": 6 });
  const answer = answerTo(slow);
  for (const letter of "steady") {
    slow.write(letter);
    await wait(100);
  }
  slow.end();
  assert.deepEqual(await answer, { status: 200, body: "steady" });
});

test("uploads stop when all of them together reach the server's limit", async () => {
  const [ada, bob] = [await tokenFor("ada"), await tokenFor("bob")];
  const mine = (await upload(ada, "mine.txt", "Already here.")).body.document;
  const full = await addDocument(db, { sourceId: await uploadSourceId(ctx), principals: ["user:bob@x.com"], passages: [] });
  const fill = (room) => db.query("update documents set room = $2 where id = $1", [full.id, room]);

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

test("uploads stop before the database is full, because then nobody could even sign in", async () => {
  const { query } = db;
  const sizes = { used: 100 * MEGABYTE, limit: 1024 * MEGABYTE };
  const sized = { ...db, query: (text, values) => (text.includes("pg_database_size") ? { rows: [sizes] } : query(text, values)) };
  const own = await startApp({ ...ctx, db: sized });
  try {
    const token = await tokenFor("ada");
    assert.equal((await sendFile(own, token, "a.txt", "Some text.")).status, 201);
    sizes.used = 0.95 * sizes.limit;
    const full = await sendFile(own, token, "b.txt", "More text.");
    assert.deepEqual([full.status, full.body.code], [409, "upload_limit"]);
    sizes.limit = null; // a server that sets no limit
    assert.equal((await sendFile(own, token, "b.txt", "More text.")).status, 201);
  } finally {
    await own.close();
  }
});

test("one person can't take the room that is meant for everyone", async () => {
  assert.ok(USER_MAX_PASSAGES * 5 <= ALL_UPLOADS_MAX_PASSAGES);
  const [ada, bob] = [await tokenFor("ada"), await tokenFor("bob")];
  const { id } = (await upload(ada, "big.txt", "Pretend this is long.")).body.document;
  await db.query("update documents set room = $2 where id = $1", [id, USER_MAX_PASSAGES - 1]);
  const refused = await upload(ada, "b.md", "# One\n\nText.\n\n# Two\n\nText.");
  assert.deepEqual([refused.status, refused.body.code], [409, "upload_limit"]);
  assert.match(refused.body.error, /Your files take up all the room/);
  assert.equal((await upload(ada, "c.txt", "One passage.")).status, 201);
  assert.equal((await upload(ada, "d.txt", "One more.")).body.code, "upload_limit");
  assert.equal((await upload(bob, "b.txt", "Somebody else's.")).status, 201);
});

test("text that takes more bytes uses up more of a person's room", async () => {
  const ada = await tokenFor("ada");
  const { id } = (await upload(ada, "big.txt", "Pretend this is long.")).body.document;
  await db.query("update documents set room = $2 where id = $1", [id, USER_MAX_PASSAGES - 1]);
  const hindi = "क".repeat(800); // one passage, and room for two
  const early = await app.call("/documents/check", { method: "POST", token: ada, json: checkOf("a.txt", hindi) });
  assert.deepEqual([early.status, early.body.code], [409, "upload_limit"]);
  assert.equal((await upload(ada, "a.txt", hindi)).body.code, "upload_limit");
  assert.equal((await upload(ada, "a.txt", "क".repeat(400))).status, 201);
});

test("documents from other sources don't use up the room for uploads", async () => {
  const drive = await addSource(db, { connector: "drive" });
  const doc = await addDocument(db, { sourceId: drive.id, principals: ["anyone"], passages: [] });
  await db.query("update documents set room = $2 where id = $1", [doc.id, ALL_UPLOADS_MAX_PASSAGES]);
  assert.equal((await upload(await tokenFor("ada"), "a.txt", "Some text.")).status, 201);
});
