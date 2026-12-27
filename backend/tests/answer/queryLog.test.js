import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { answerQuestion } from "../../src/answer/answerQuestion.js";
import { queryLogWritten } from "../../src/answer/queryLog.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testCtx } from "../helpers/fakes.js";
import { addDocument, addSource, addUser } from "../helpers/seed.js";

let db;
let asked;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(async () => {
  await resetDb(db);
  const row = await addUser(db, { email: "ana@x.com" });
  const source = await addSource(db);
  await addDocument(db, { sourceId: source.id, title: "Travel", principals: ["domain:x.com"], passages: ["The hotel limit is 180."] });
  asked = { user: { id: row.id, isDemo: false, personaKey: null }, principals: ["domain:x.com"], question: "What is the hotel limit?" };
});

const logged = async () => (await db.query("select count(*)::int as n from query_log")).rows[0].n;

/** The same database, except that writing the log waits until `release()`. */
function slowLog() {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const query = async (sql, params) => {
    if (sql.includes("insert into query_log")) await held;
    return db.query(sql, params);
  };
  return { db: { ...db, query }, release };
}

test("the reader gets the answer before the log is written, and it is still written", { timeout: 20_000 }, async () => {
  const slow = slowLog();
  const response = await answerQuestion(testCtx({ db: slow.db }), asked);
  assert.equal(response.status, "answered");
  assert.equal(await logged(), 0);

  let isDrained = false;
  const drained = queryLogWritten().then(() => (isDrained = true));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(isDrained, false, "shutting down has to wait for this write");
  slow.release();
  await drained;
  assert.equal(await logged(), 1);
});

test("a write that fails after the answer has gone is still reported", async (t) => {
  const lines = [];
  t.mock.method(console, "error", (line) => lines.push(line));
  const query = (sql, params) =>
    sql.includes("insert into query_log") ? Promise.reject(new Error("disk full")) : db.query(sql, params);
  await answerQuestion(testCtx({ db: { ...db, query } }), asked);
  await queryLogWritten();
  assert.deepEqual(lines, ["[answer] could not log a question: disk full"]);
});
