import assert from "node:assert/strict";
import { test } from "node:test";
import { createDb } from "../src/db/client.js";
import { retryUntilDone } from "../src/lib/retry.js";

const url = process.env.TEST_DATABASE_URL;
const pidOf = async (tx) => (await tx.query("select pg_backend_pid() as pid")).rows[0].pid;

// PGlite runs inside this process, so there is no connection to lose.
for (const when of ["while a query runs", "between two queries"]) {
  test(`losing the connection ${when} fails the transaction, not the server`, { skip: !url && "needs TEST_DATABASE_URL" }, async (t) => {
    t.mock.method(console, "error", () => {});
    const [db, admin] = await Promise.all([createDb({ databaseUrl: url }), createDb({ databaseUrl: url })]);
    t.after(() => Promise.all([db.close(), admin.close()]));

    const work = db.tx(async (tx) => {
      const kill = admin.query.bind(null, "select pg_terminate_backend($1)", [await pidOf(tx)]);
      if (when === "while a query runs") {
        setTimeout(kill, 100);
        await tx.query("select pg_sleep(5)");
      } else {
        await kill();
        await new Promise((resolve) => setTimeout(resolve, 300));
        await tx.query("select 1");
      }
    });

    await assert.rejects(work);
    assert.equal((await db.query("select 1 as ok")).rows[0].ok, 1); // the broken connection isn't reused
  });
}

test("a query that never comes back is given up, and its connection isn't used again", { skip: !url && "needs TEST_DATABASE_URL" }, async (t) => {
  t.mock.method(console, "error", () => {});
  const db = await createDb({ databaseUrl: url, queryTimeoutMs: 200 });
  t.after(() => db.close());
  await assert.rejects(db.tx((tx) => tx.query("select pg_sleep(3)")), /timeout/i);
  for (let i = 0; i < 6; i += 1) assert.equal((await db.query("select 1 as ok")).rows[0].ok, 1);
});

test("work is repeated with growing pauses until it succeeds", async () => {
  const waits = [];
  let tries = 0;
  const work = async () => (tries += 1) === 5;
  await retryUntilDone(work, { delaysMs: [5, 15, 60], sleep: async (ms) => waits.push(ms) });
  assert.deepEqual([tries, waits], [5, [5, 15, 60, 60]]);
});
