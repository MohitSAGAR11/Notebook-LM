/**
 * How many times one question waits for the database, one wait after another,
 * before the reader has the answer: the old way and the new way on the same data.
 *
 *   npm run bench            (TEST_DATABASE_URL for a real Postgres, else PGlite)
 *
 * The wait is SIMULATED: round trips times SIMULATED_TRIP_MS, standing for a
 * server and database far apart (each trip really sleeps that long). The models are stand-ins, and opening a
 * connection is not included. The old way is rebuilt here from the code it replaced.
 */
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { answerQuestion } from "../src/answer/answerQuestion.js";
import { queryLogWritten } from "../src/answer/queryLog.js";
import { attachUser } from "../src/auth/middleware.js";
import { principalsForEmail } from "../src/auth/principals.js";
import { createSessionToken } from "../src/auth/session.js";
import { toPublicUser } from "../src/auth/users.js";
import { createLlm } from "../src/llm/gateway.js";
import { createTestDb } from "../tests/helpers/db.js";
import { testConfig, testCtx } from "../tests/helpers/fakes.js";
import { addDocument, addSource, addUser } from "../tests/helpers/seed.js";

const SIMULATED_TRIP_MS = 170;
const REPLY = "180 pounds [1].";
const HISTORY = [
  { role: "user", content: "What is the hotel limit in London?" },
  { role: "assistant", content: REPLY },
];

/**
 * The same database, far away: each statement, and each begin and commit, takes a
 * round trip. `waited()` is the longest chain of trips that have come back, so
 * trips made side by side count once, and one still under way doesn't count.
 */
function farAway(db) {
  let waited = 0;
  const trip = async (work) => {
    const before = waited;
    await sleep(SIMULATED_TRIP_MS);
    const result = await work();
    waited = Math.max(waited, before + 1);
    return result;
  };
  const distant = (runner) => ({ query: (sql, params) => trip(() => runner.query(sql, params)) });
  const tx = async (work) => {
    await trip(() => {}); // begin
    return db.tx(async (inner) => {
      const result = await work(distant(inner));
      await trip(() => {}); // commit
      return result;
    });
  };
  return { db: { ...distant(db), tx }, waited: () => waited };
}

/** Quota as it was taken: a transaction with a lock, a count and an insert. */
const oldReserve = (db) =>
  db.tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock($1, hashtext($2))", [728_118, "groq"]);
    await tx.query("select coalesce(sum(requests), 0)::int as total from llm_usage where provider = $1", ["groq"]);
    await tx.query(
      `insert into llm_usage (provider, model, day, requests, failures) values ('groq', 'bench', current_date, 1, 0)
       on conflict (provider, model, day) do update set requests = llm_usage.requests + 1`,
    );
  });

const OLD = {
  async signIn(ctx, account) {
    const { rows } = await ctx.db.query("select * from users where id = $1", [account.id]);
    return { user: toPublicUser(ctx.config, rows[0]), principals: await principalsForEmail(ctx, rows[0].email) };
  },
  llm: (ctx) => ({
    isConfigured: () => true,
    complete: async () => {
      await oldReserve(ctx.db);
      return { text: REPLY, provider: "groq", model: "bench" };
    },
  }),
  afterAnswer: queryLogWritten, // it used to be awaited before the reply
};

const NEW = {
  async signIn(ctx, account) {
    const headers = { authorization: `Bearer ${await createSessionToken(ctx, account.id)}` };
    const req = { path: "/chat", get: (name) => headers[name] };
    await attachUser(ctx)(req, { set: () => {} }, () => {});
    return { user: req.user, principals: req.principals };
  },
  llm: (ctx) =>
    createLlm({
      config: ctx.config,
      db: ctx.db,
      now: ctx.now,
      fetchImpl: async () => Response.json({ model: "bench", choices: [{ message: { content: REPLY } }] }),
    }),
  afterAnswer: async () => {},
};

async function ask(db, way, { account, question, history }) {
  const config = testConfig({ GROQ_API_KEY: "bench-key", COMPANY_DOMAINS: "x.com", RERANK_ENABLED: "false" });
  const far = farAway(db);
  const ctx = testCtx({ db: far.db, config });
  const reader = await way.signIn(ctx, account);
  const response = await answerQuestion({ ...ctx, llm: way.llm(ctx) }, { ...reader, question, history });
  await way.afterAnswer();
  const trips = far.waited();
  await queryLogWritten();
  return {
    trips,
    same: {
      principals: [...reader.principals].sort(),
      status: response.status,
      answer: response.answer,
      cited: response.citations.map((c) => c.documentId),
    },
  };
}

async function seed(db) {
  const member = await addUser(db, { email: "ana@x.com" });
  const guest = await addUser(db, { email: "guest-1@guest.invalid" });
  await db.query("update users set guest_expires_at = now() + interval '1 day' where id = $1", [guest.id]);
  const source = await addSource(db);
  const passages = ["The hotel limit in London is 180 pounds per night."];
  await addDocument(db, { sourceId: source.id, title: "Travel", principals: ["domain:x.com"], passages });
  await addDocument(db, { sourceId: source.id, title: "My notes", principals: [`user:${guest.email}`], passages });
  const question = "What is the hotel limit in London?";
  return [
    ["signed in", { account: member, question, history: [] }],
    ["guest", { account: guest, question, history: [] }],
    ["follow-up", { account: member, question: "And what about it?", history: HISTORY }],
  ];
}

const db = await createTestDb();
try {
  console.log(`Waits for the database per question. SIMULATED at ${SIMULATED_TRIP_MS} ms per round trip.`);
  console.log("question     round trips old -> new    simulated wait old -> new");
  for (const [name, asked] of await seed(db)) {
    const before = await ask(db, OLD, asked);
    const after = await ask(db, NEW, asked);
    assert.equal(before.same.status, "answered");
    assert.deepEqual(after.same, before.same, `${name}: the two ways must agree`);
    const wait = (trips) => `${((trips * SIMULATED_TRIP_MS) / 1000).toFixed(2)} s`;
    console.log(
      `${name.padEnd(13)}${String(before.trips).padStart(8)} -> ${String(after.trips).padEnd(14)}${wait(before.trips)} -> ${wait(after.trips)}`,
    );
  }
} finally {
  await db.close();
}
