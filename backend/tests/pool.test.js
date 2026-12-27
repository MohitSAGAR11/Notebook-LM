import assert from "node:assert/strict";
import { test } from "node:test";
import { createDb } from "../src/db/client.js";

const url = process.env.TEST_DATABASE_URL;
const pidOf = async (db) => (await db.query("select pg_backend_pid() as pid")).rows[0].pid;

test("a connection is still there for a question asked a moment later", { skip: !url && "needs TEST_DATABASE_URL" }, async (t) => {
  const db = await createDb({ databaseUrl: url });
  t.after(() => db.close());
  const first = await pidOf(db);
  await new Promise((resolve) => setTimeout(resolve, 12_000)); // longer than the 10 s it used to be kept
  assert.equal(await pidOf(db), first);
});
