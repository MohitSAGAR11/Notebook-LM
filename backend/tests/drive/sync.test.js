import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { DriveError } from "../../src/connectors/drive/errors.js";
import { getSource } from "../../src/connectors/sources.js";
import { startSyncSchedule, syncDueSources, syncSource } from "../../src/connectors/sync.js";
import { createTestDb } from "../helpers/db.js";
import { testConfig, testCtx } from "../helpers/fakes.js";
import { addSource } from "../helpers/seed.js";
import { connectedFolder, doc, quietly } from "./helpers/setup.js";

const MINUTE = 60_000;
const STATS = { added: 1, updated: 0, removed: 0, unchanged: 0, embedded: 1, restricted: 0 };

let db;
let ctx;
before(async () => {
  db = await createTestDb();
  ctx = testCtx({ db });
});
after(() => db.close());

const addDrive = () => addSource(db, { connector: "drive", config: { folderId: "f" } });
const row = async (id) => (await db.query("select * from sources where id = $1", [id])).rows[0];
const using = (drive) => ({ connectors: { drive } });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("a real Drive source syncs through the shared runner", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", doc("Alpha."));
  const source = await syncSource(brain.ctx, brain.sourceId);
  assert.deepEqual([source.status, source.lastError, source.stats.added], ["idle", null, 1]);
  assert.ok(source.lastSyncedAt);
  assert.equal("lease" in source.stats, false);
});

test("a source is never synced twice at the same time", async () => {
  const { id } = await addDrive();
  const refusals = [];
  let release;
  const everyoneElseRefused = new Promise((resolve) => (release = resolve));
  let active = 0;
  let mostActive = 0;
  const held = async () => {
    active += 1;
    mostActive = Math.max(mostActive, active);
    await Promise.race([everyoneElseRefused, wait(15_000)]);
    active -= 1;
    return STATS;
  };
  const attempt = () =>
    syncSource(ctx, id, using(held)).catch((err) => {
      refusals.push([err.status, err.code]);
      if (refusals.length === 3) release();
    });
  await Promise.all([attempt(), attempt(), attempt(), attempt()]);
  assert.equal(mostActive, 1);
  assert.deepEqual(refusals, Array(3).fill([409, "already_syncing"]));
  assert.equal((await syncSource(ctx, id, using(async () => STATS))).status, "idle"); // free again afterwards
});

test("a run that died is shown as failed, and only blocks the next one until its lease ends", async () => {
  const { id } = await addDrive();
  const abandon = (until) =>
    db.query("update sources set status = 'syncing', last_sync_stats = $2 where id = $1", [
      id,
      JSON.stringify({ lease: { runId: "dead", until: until.toISOString() } }),
    ]);
  await abandon(new Date(Date.now() + MINUTE));
  await assert.rejects(syncSource(ctx, id, using(async () => STATS)), (err) => err.code === "already_syncing");

  await abandon(new Date(Date.now() - 1000));
  assert.equal((await getSource(ctx, id)).status, "error");
  assert.equal((await syncSource(ctx, id, using(async () => STATS))).status, "idle");
});

test("a run that was paused past its lease must stop, and can't overwrite the run that took over", async (t) => {
  const { id } = await addDrive();
  let reachedTheEnd = false;
  const paused = async (_ctx, _source, { checkpoint }) => {
    checkpoint(); // fine so far
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 6 * MINUTE });
    await db.query("update sources set last_sync_stats = $2 where id = $1", [
      id,
      JSON.stringify({ lease: { runId: "newer-run", until: new Date(Date.now() + MINUTE).toISOString() } }),
    ]);
    checkpoint();
    reachedTheEnd = true;
    return STATS;
  };
  await quietly(() => syncSource(ctx, id, using(paused)));
  assert.equal(reachedTheEnd, false);
  const after = await row(id);
  assert.deepEqual([after.status, after.last_sync_stats.lease.runId, after.last_error], ["syncing", "newer-run", null]);
});

test("a long run keeps renewing its lease", async (t) => {
  const { id } = await addDrive();
  t.mock.timers.enable({ apis: ["setInterval"] });
  const until = async () => Date.parse((await row(id)).last_sync_stats.lease.until);
  await syncSource(ctx, id, using(async () => {
    const first = await until();
    t.mock.timers.tick(MINUTE);
    await wait(200);
    assert.ok((await until()) > first);
    return STATS;
  }));
});

test("a failure is recorded in words a person can read, and internals stay in the log", async () => {
  const { id } = await addDrive();
  const good = await syncSource(ctx, id, using(async () => STATS));
  const failWith = (error) => quietly(() => syncSource(ctx, id, using(async () => Promise.reject(error))));

  const known = await failWith(new DriveError("The connected folder is in the trash."));
  assert.deepEqual([known.result.status, known.result.lastError], ["error", "The connected folder is in the trash."]);
  assert.deepEqual(known.result.lastSyncedAt, good.lastSyncedAt); // still the last good one
  assert.deepEqual(known.result.stats, STATS);

  const unknown = await failWith(new Error("connect postgres://user:hunter2@host"));
  assert.doesNotMatch(unknown.result.lastError, /hunter2|postgres/);
  assert.match(unknown.lines.join(), /hunter2/);
});

test("files that couldn't be read are mentioned even though the sync worked", async () => {
  const { id } = await addDrive();
  const partly = async () => ({ ...STATS, failed: 2, failures: [{ externalId: "x", reason: "That PDF has no text in it." }] });
  const source = await syncSource(ctx, id, using(partly));
  assert.equal(source.status, "idle");
  assert.match(source.lastError, /^2 files couldn't be read\. That PDF has no text/);
});

test("a subfolder that couldn't be listed is mentioned, with what that means for its files", async () => {
  const { id } = await addDrive();
  const source = await syncSource(ctx, id, using(async () => ({ ...STATS, unreadableFolders: 1 })));
  assert.equal(source.status, "idle");
  assert.match(source.lastError, /^1 folder couldn't be opened, so only admins can see its files/);
  const both = await syncSource(ctx, id, using(async () => ({ ...STATS, unreadableFolders: 2, failed: 1, failures: [{ reason: "No text." }] })));
  assert.match(both.lastError, /^2 folders couldn't be opened, so only admins can see their files.* 1 file couldn't be read\. No text\./);
});

test("unknown and malformed ids are a 404", async () => {
  for (const id of ["nope", "11111111-1111-4111-8111-111111111111"]) {
    await assert.rejects(syncSource(ctx, id), (err) => err.status === 404);
  }
});

test("only sources that are due are synced, and a busy one doesn't stop the others", async () => {
  await db.query("delete from sources");
  const [fresh, stale, never, busy] = [await addDrive(), await addDrive(), await addDrive(), await addDrive()];
  await addSource(db, { connector: "upload" });
  await db.query("update sources set last_synced_at = now() where id = $1", [fresh.id]);
  await db.query("update sources set last_synced_at = now() - interval '2 hours' where id = $1", [stale.id]);
  await db.query("update sources set status = 'syncing', last_sync_stats = $2 where id = $1", [
    busy.id,
    JSON.stringify({ lease: { runId: "other", until: new Date(Date.now() + MINUTE).toISOString() } }),
  ]);
  const { result } = await quietly(() => syncDueSources(ctx, { olderThanMs: 30 * MINUTE, ...using(async () => STATS) }));
  assert.deepEqual(result.map((s) => s.id).sort(), [stale.id, never.id].sort());
});

/** A database with nothing connected that counts how often it is asked. */
function idleDb() {
  const queries = [];
  return { queries, query: async (sql) => (queries.push(sql), { rows: [], rowCount: 0 }) };
}
const settled = () => new Promise((resolve) => setImmediate(resolve));

test("with nothing connected the database is asked once per interval, no more", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const idle = idleDb();
  const stop = startSyncSchedule(testCtx({ db: idle, config: testConfig({ SYNC_INTERVAL_MINUTES: "30" }) }));
  await settled();
  assert.equal(idle.queries.length, 1);
  t.mock.timers.tick(29 * MINUTE);
  await settled();
  assert.equal(idle.queries.length, 1);
  t.mock.timers.tick(MINUTE);
  await settled();
  assert.equal(idle.queries.length, 2);
  stop();
  t.mock.timers.tick(120 * MINUTE);
  await settled();
  assert.equal(idle.queries.length, 2);
});

test("an interval of 0 turns the schedule off completely", async () => {
  const idle = idleDb();
  startSyncSchedule(testCtx({ db: idle, config: testConfig({ SYNC_INTERVAL_MINUTES: "0" }) }))();
  await settled();
  assert.equal(idle.queries.length, 0);
});

test("a scheduled run that fails is logged and the schedule goes on", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const broken = { query: async () => Promise.reject(new Error(`database asleep ${(calls += 1)}`)) };
  const { lines } = await quietly(async () => {
    const stop = startSyncSchedule(testCtx({ db: broken, config: testConfig({ SYNC_INTERVAL_MINUTES: "30" }) }));
    await settled();
    t.mock.timers.tick(30 * MINUTE);
    await settled();
    stop();
  });
  assert.equal(calls, 2);
  assert.match(lines[0], /scheduled run failed: database asleep/);
});
