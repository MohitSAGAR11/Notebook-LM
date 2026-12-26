import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createLlm, VISITOR_SHARE_USED } from "../../src/llm/gateway.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testConfig } from "../helpers/fakes.js";

/** Visitors can be anybody, so together they get only part of each provider's day. */
const ONE_PROVIDER = { OPENROUTER_API_KEY: "k1", LLM_DAILY_LIMITS: '{"openrouter":10}' };
const TWO_PROVIDERS = { ...ONE_PROVIDER, GROQ_API_KEY: "k2", LLM_DAILY_LIMITS: '{"openrouter":10,"groq":5}' };

let db;
let day;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(async () => {
  await resetDb(db);
  day = new Date("2026-03-01T12:00:00Z");
});

/** `sent` lists the provider of every request that really went out. */
function gateway({ env = ONE_PROVIDER, visitorSharePercent, status = 200, database = db } = {}) {
  const sent = [];
  const fetchImpl = async (url) => {
    sent.push(url.includes("groq") ? "groq" : "openrouter");
    return Response.json({ choices: [{ message: { content: "ok" } }] }, { status });
  };
  const base = testConfig(env);
  const config = { ...base, llm: { ...base.llm, ...(visitorSharePercent === undefined ? {} : { visitorSharePercent }) } };
  return { sent, llm: createLlm({ config, db: database, now: () => day, fetchImpl }) };
}

const messages = [{ role: "user", content: "hi" }];
const asVisitor = (llm) => llm.complete({ messages, isVisitor: true });
const asReal = (llm) => llm.complete({ messages });
const codes = async (work) => (await Promise.allSettled(work)).map((r) => (r.status === "fulfilled" ? "ok" : r.reason.code));
const inTurn = async (count, ask) => {
  const seen = [];
  for (let i = 0; i < count; i += 1) seen.push(...(await codes([ask()])));
  return seen;
};
const count = (list, value) => list.filter((item) => item === value).length;

test("visitors stop at 60 percent and real accounts keep the rest", async () => {
  const { llm, sent } = gateway();
  const visitors = await inTurn(8, () => asVisitor(llm));
  assert.deepEqual([count(visitors, "ok"), count(visitors, VISITOR_SHARE_USED), sent.length], [6, 2, 6]);
  const real = await inTurn(5, () => asReal(llm));
  assert.deepEqual(real, ["ok", "ok", "ok", "ok", "llm_unavailable"]);
  assert.equal(sent.length, 10);
});

test("the refusal is a readable 503 and says that nothing was sent", async () => {
  const { llm } = gateway({ visitorSharePercent: 0 });
  await assert.rejects(asVisitor(llm), (err) => {
    assert.deepEqual([err.status, err.code, err.requestsSent], [503, VISITOR_SHARE_USED, 0]);
    assert.match(err.message, /visitors are used up/);
    return true;
  });
});

test("the share holds for requests that arrive together, and so does the full limit", async () => {
  const { llm, sent } = gateway();
  const visitors = await codes(Array.from({ length: 30 }, () => asVisitor(llm)));
  assert.deepEqual([count(visitors, "ok"), sent.length], [6, 6]);
  const mixed = await codes(Array.from({ length: 30 }, (_, i) => (i % 2 ? asVisitor(llm) : asReal(llm))));
  assert.deepEqual([count(mixed, "ok"), sent.length], [4, 10]);
});

test("a restart or a second server doesn't give visitors a new share", async () => {
  const first = gateway();
  await inTurn(6, () => asVisitor(first.llm));
  const second = gateway();
  assert.deepEqual(await inTurn(1, () => asVisitor(second.llm)), [VISITOR_SHARE_USED]);
  assert.equal(second.sent.length, 0);
});

test("each provider has its own share, and the next UTC day starts again", async () => {
  const { llm, sent } = gateway({ env: TWO_PROVIDERS });
  const visitors = await inTurn(10, () => asVisitor(llm));
  assert.deepEqual([count(sent, "openrouter"), count(sent, "groq"), count(visitors, "ok")], [6, 3, 9]);
  day = new Date("2026-03-02T00:00:01Z");
  assert.deepEqual(await inTurn(1, () => asVisitor(llm)), ["ok"]);
});

test("real use doesn't shrink the share, but the full limit still counts everyone", async () => {
  const { llm } = gateway();
  await inTurn(8, () => asReal(llm));
  assert.deepEqual(await inTurn(3, () => asVisitor(llm)), ["ok", "ok", "llm_unavailable"]);
});

test("a visitor's request that fails still uses up the share", async () => {
  const { llm, sent } = gateway({ status: 500 });
  const visitors = await inTurn(8, () => asVisitor(llm));
  assert.equal(sent.length, 6);
  assert.deepEqual([visitors[5], visitors[6]], ["llm_unavailable", VISITOR_SHARE_USED]);
  const { rows } = await db.query("select sum(requests)::int as requests, sum(failures)::int as failures from llm_usage");
  assert.deepEqual(rows[0], { requests: 6, failures: 6 });
});

test("the share can be changed, and is rounded down", async () => {
  const sentWith = async (visitorSharePercent, env) => {
    await resetDb(db);
    const { llm, sent } = gateway({ visitorSharePercent, env });
    await inTurn(11, () => asVisitor(llm));
    return sent.length;
  };
  assert.equal(await sentWith(0), 0);
  assert.equal(await sentWith(25), 2);
  assert.equal(await sentWith(100), 10);
  assert.equal(await sentWith(60, { ...ONE_PROVIDER, LLM_DAILY_LIMITS: '{"openrouter":1}' }), 0);
});

test("when nothing can be counted visitors wait and real accounts go on", async (t) => {
  const error = t.mock.method(console, "error", () => {});
  const down = async () => {
    throw new Error("db down");
  };
  const { llm, sent } = gateway({ database: { query: down, tx: down } });
  assert.deepEqual(await inTurn(1, () => asVisitor(llm)), ["llm_unavailable"]);
  assert.equal(sent.length, 0);
  assert.deepEqual(await inTurn(1, () => asReal(llm)), ["ok"]);
  assert.match(error.mock.calls[0].arguments[0], /could not count usage/);
});

test("a local model has no limit to share", async () => {
  const { llm, sent } = gateway({ env: { OLLAMA_MODEL: "qwen3:4b" } });
  await inTurn(8, () => asVisitor(llm));
  assert.equal(sent.length, 8);
});
