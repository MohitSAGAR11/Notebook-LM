import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createDb } from "../../src/db/client.js";
import { createUsage } from "../../src/llm/usage.js";
import { createTestDb, resetDb } from "../helpers/db.js";

const NOW = () => new Date("2026-03-01T12:00:00Z");
const ENTRY = { name: "groq", model: "m", dailyLimit: 20 };

let db;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(() => resetDb(db));

const counted = async (database) =>
  (await database.query("select coalesce(sum(requests), 0)::int as n from llm_usage")).rows[0].n;

test("taking a place costs the database one round trip", async () => {
  const calls = [];
  const watched = {
    query: (...args) => calls.push("query") && db.query(...args),
    tx: (work) => calls.push("tx") && db.tx(work),
  };
  assert.equal(await createUsage({ db: watched, now: NOW }).reserve(ENTRY, { isVisitor: false }), "ok");
  assert.deepEqual(calls, ["query"]);
});

/** What a server from before the database function does, which still runs while a new one is deployed. */
const reserveAsOlderServersDo = (database) =>
  database.tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock($1, hashtext($2))", [728_118, ENTRY.name]);
    const { rows } = await tx.query(
      "select coalesce(sum(requests), 0)::int as total from llm_usage where provider = $1 and day = $2",
      [ENTRY.name, "2026-03-01"],
    );
    if (rows[0].total >= ENTRY.dailyLimit) return "limit_reached";
    await tx.query(
      `insert into llm_usage (provider, model, day, requests, failures) values ($1, $2, $3, 1, 0)
       on conflict (provider, model, day) do update set requests = llm_usage.requests + 1`,
      [ENTRY.name, ENTRY.model, "2026-03-01"],
    );
    return "ok";
  });

/** A real Postgres with several connections; PGlite has one, so nothing can arrive together there. */
async function openPools(t, count) {
  const adminUrl = process.env.TEST_DATABASE_URL;
  if (!adminUrl) return null;
  const admin = await createDb({ databaseUrl: adminUrl });
  try {
    await admin.query("select 1");
  } catch (err) {
    t.diagnostic(`Postgres can't be reached: ${err.message}`);
    return null;
  } finally {
    await admin.close();
  }
  const url = new URL(adminUrl);
  url.pathname = `/${(await db.query("select current_database() as name")).rows[0].name}`;
  const pools = await Promise.all(Array.from({ length: count }, () => createDb({ databaseUrl: url.href })));
  t.after(() => Promise.all(pools.map((pool) => pool.close())));
  return pools;
}

const NEEDS_POSTGRES = "needs a reachable Postgres in TEST_DATABASE_URL";

test("reservations that arrive together never pass the limit, on old and new servers alike", async (t) => {
  const pools = await openPools(t, 4);
  if (!pools) return t.skip(NEEDS_POSTGRES);
  const reservations = Array.from({ length: 80 }, (_, i) => {
    const pool = pools[i % pools.length];
    return i % 3 === 0 ? reserveAsOlderServersDo(pool) : createUsage({ db: pool, now: NOW }).reserve(ENTRY, { isVisitor: false });
  });
  const outcomes = await Promise.all(reservations);
  assert.equal(outcomes.filter((o) => o === "ok").length, ENTRY.dailyLimit);
  assert.equal(outcomes.filter((o) => o === "limit_reached").length, 80 - ENTRY.dailyLimit);
  assert.equal(await counted(db), ENTRY.dailyLimit);
});

test("visitors arriving together get their share of the limit and no more", async (t) => {
  const pools = await openPools(t, 4);
  if (!pools) return t.skip(NEEDS_POSTGRES);
  const outcomes = await Promise.all(
    Array.from({ length: 60 }, (_, i) =>
      createUsage({ db: pools[i % 4], now: NOW, visitorSharePercent: 50 }).reserve(ENTRY, { isVisitor: true }),
    ),
  );
  assert.equal(outcomes.filter((o) => o === "ok").length, 10);
  assert.equal(outcomes.filter((o) => o === "visitor_share_used").length, 50);
  assert.equal(await counted(db), 10);
});

test("a provider without a daily limit is counted and never refused, even with no visitor share", async () => {
  const usage = createUsage({ db, now: NOW, visitorSharePercent: 0 });
  assert.equal(await usage.reserve({ name: "ollama", model: "m" }, { isVisitor: true }), "ok");
  assert.equal(await counted(db), 1);
});

test("nobody gets a place while the function that counts them is missing", async () => {
  const beforeMigration = {
    query: async () => {
      throw Object.assign(new Error("function reserve_llm_request(...) does not exist"), { code: "42883" });
    },
  };
  const usage = createUsage({ db: beforeMigration, now: NOW });
  assert.equal(await usage.reserve(ENTRY, { isVisitor: false }), "not_counted");
  assert.equal(await usage.reserve(ENTRY, { isVisitor: true }), "not_counted");
});
