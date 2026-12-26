import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { createLlm } from "../../src/llm/gateway.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testConfig } from "../helpers/fakes.js";

const KEYS = { OPENROUTER_API_KEY: "sk-or-secret-1", GROQ_API_KEY: "gsk_secret_2", GEMINI_API_KEY: "AIzaSecret3" };
const MESSAGES = [{ role: "user", content: "the confidential prompt" }];

let db;
let day;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(async () => {
  await resetDb(db);
  day = new Date("2026-03-01T23:30:00Z");
});

// Factories, because a response body can only be read once.
const reply = (content, extra = {}) => () => Response.json({ model: "served-model", choices: [{ message: { content }, ...extra }] });
const failure = (status, body = { error: { message: "nope" } }) => () => Response.json(body, { status });

/** A gateway over scripted replies, keyed by provider host. */
function gateway(script, { env = KEYS, timeoutMs, database = db, visitorSharePercent } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const host = new URL(url).host;
    const name = ["openrouter", "groq", "google", "11434"].find((n) => host.includes(n));
    calls.push({ name, url, headers: init.headers, body: JSON.parse(init.body) });
    return script[name]();
  };
  const base = testConfig(env);
  const config = { ...base, llm: { ...base.llm, ...(visitorSharePercent === undefined ? {} : { visitorSharePercent }) } };
  const llm = createLlm({ config, db: database, now: () => day, fetchImpl, timeoutMs });
  return { llm, calls, names: () => calls.map((c) => c.name) };
}

function captureLogs(t) {
  const lines = [];
  for (const level of ["log", "info", "warn", "error"]) {
    t.mock.method(console, level, (...args) => lines.push(args.map(String).join(" ")));
  }
  return () => lines.join("\n");
}

function assertNoSecrets(text) {
  for (const key of Object.values(KEYS)) assert.ok(!text.includes(key), `leaked ${key}`);
  assert.doesNotMatch(text, /confidential prompt/);
}

const dbDown = async () => {
  throw new Error("db down");
};
const brokenDb = { query: dbDown, tx: dbDown };

const ask = (llm) => llm.complete({ messages: MESSAGES, purpose: "answer" });
const usage = async () => (await db.query("select provider, model, day::text, requests, failures from llm_usage order by provider, day")).rows;

test("the first provider answers and is counted under the requested model", async () => {
  const { llm, names, calls } = gateway({ openrouter: reply(" Hello ") });
  assert.deepEqual(await ask(llm), { text: "Hello", provider: "openrouter", model: "served-model" });
  assert.deepEqual(names(), ["openrouter"]);
  assert.deepEqual(calls[0].body.models, ["nvidia/nemotron-3-ultra-550b-a55b:free", "openrouter/free"]);
  assert.deepEqual(await usage(), [
    { provider: "openrouter", model: "nvidia/nemotron-3-ultra-550b-a55b:free", day: "2026-03-01", requests: 1, failures: 0 },
  ]);
});

for (const status of [404, 408, 429, 500, 503]) {
  test(`falls through on ${status}`, async (t) => {
    captureLogs(t);
    const { llm, names } = gateway({ openrouter: failure(status), groq: reply("ok") });
    assert.equal((await ask(llm)).provider, "groq");
    assert.deepEqual(names(), ["openrouter", "groq"]);
  });
}

test("falls through on network errors, empty, thinking-only and broken replies, in order", async (t) => {
  captureLogs(t);
  const network = () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
  };
  const { llm, names } = gateway({ openrouter: network, groq: reply(""), google: reply("from gemini") });
  assert.equal((await ask(llm)).text, "from gemini");
  assert.deepEqual(names(), ["openrouter", "groq", "google"]);

  const second = gateway({ openrouter: reply("<think>only thoughts"), groq: () => new Response("<html>"), google: reply("<think>x</think>yes") });
  assert.equal((await ask(second.llm)).text, "yes");
});

test("an error reported inside a 200 is not treated as an answer", async (t) => {
  captureLogs(t);
  const { llm } = gateway({ openrouter: reply("half an ans", { error: { code: 502 } }), groq: reply("whole answer") });
  assert.equal((await ask(llm)).text, "whole answer");
});

test("a request the provider calls malformed stops the chain: the next one would reject it too", async (t) => {
  captureLogs(t);
  for (const status of [400, 413, 422]) {
    const { llm, names } = gateway({ openrouter: failure(status), groq: reply("ok") });
    await assert.rejects(ask(llm), { status: 503, code: "llm_unavailable" });
    assert.deepEqual(names(), ["openrouter"]);
  }
});

test("a bad key or empty balance at one provider doesn't take the others down", async (t) => {
  const logs = captureLogs(t);
  for (const status of [401, 402, 403]) {
    const { llm, names } = gateway({ openrouter: failure(status), groq: reply("ok") });
    assert.equal((await ask(llm)).provider, "groq");
    assert.deepEqual(names(), ["openrouter", "groq"]);
  }
  assert.match(logs(), /openrouter.*key rejected/);
});

test("a server that never replies times out and the next one is used", async (t) => {
  captureLogs(t);
  const server = createServer(() => {}); // accepts and stays silent
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.closeAllConnections() ?? server.close());
  const silent = `http://127.0.0.1:${server.address().port}/`;
  const fetchImpl = (url, init) => (url.includes("openrouter") ? fetch(silent, init) : Promise.resolve(reply("ok")()));
  const llm = createLlm({ config: testConfig(KEYS), db, now: () => day, fetchImpl, timeoutMs: 100 });
  assert.equal((await ask(llm)).provider, "groq");
});

test("keys, prompts and provider messages never reach the logs or the thrown error", async (t) => {
  const logs = captureLogs(t);
  const echo = failure(500, { error: { message: `bad key ${KEYS.OPENROUTER_API_KEY} for the confidential prompt` } });
  const badHeader = () => {
    throw new TypeError(`Headers.append: "Bearer ${KEYS.GROQ_API_KEY}" is an invalid header value.`);
  };
  const { llm } = gateway({ openrouter: echo, groq: badHeader, google: failure(401, { error: KEYS.GEMINI_API_KEY }) });
  const err = await ask(llm).catch((e) => e);
  assert.equal(err.code, "llm_unavailable");
  assertNoSecrets(`${err.stack} ${JSON.stringify(err)} ${err.cause}`);
  assert.match(logs(), /openrouter.*HTTP 500[\s\S]*groq.*TypeError[\s\S]*gemini.*key rejected/);
  assertNoSecrets(logs());
});

test("each key goes only to its own provider, in a header and never in the URL", async (t) => {
  captureLogs(t);
  const { llm, calls } = gateway({ openrouter: failure(429), groq: failure(429), google: reply("ok") });
  await ask(llm);
  assert.deepEqual(calls.map((c) => c.headers.Authorization), Object.values(KEYS).map((k) => `Bearer ${k}`));
  for (const call of calls) assertNoSecrets(call.url);
});

test("a provider that reached its daily limit is skipped until the next UTC day", async (t) => {
  captureLogs(t);
  const env = { ...KEYS, LLM_DAILY_LIMITS: '{"openrouter":2}' };
  const { llm, names } = gateway({ openrouter: reply("a"), groq: reply("b") }, { env });
  for (let i = 0; i < 3; i += 1) await ask(llm);
  assert.deepEqual(names(), ["openrouter", "openrouter", "groq"]);
  day = new Date("2026-03-02T00:01:00Z");
  assert.equal((await ask(llm)).provider, "openrouter");
});

test("the limit covers the provider, whatever model was used, and failures count", async (t) => {
  captureLogs(t);
  await db.query("insert into llm_usage (provider, model, day, requests) values ('openrouter', 'old-model', '2026-03-01', 49)");
  const { llm, names } = gateway({ openrouter: failure(500), groq: reply("b") });
  await ask(llm);
  await ask(llm);
  assert.deepEqual(names(), ["openrouter", "groq", "groq"]);
  const row = (await usage()).find((r) => r.model.startsWith("nvidia/"));
  assert.deepEqual([row.requests, row.failures], [1, 1]);
});

test("a limit of 0 switches a provider off, and every provider used up is a 503", async (t) => {
  captureLogs(t);
  const env = { ...KEYS, LLM_DAILY_LIMITS: '{"openrouter":0,"groq":0,"gemini":0}' };
  const { llm, calls } = gateway({}, { env });
  await assert.rejects(ask(llm), { status: 503, code: "llm_unavailable" });
  assert.equal(calls.length, 0);
});

test("a database failure while counting is logged and the answer still comes", async (t) => {
  const logs = captureLogs(t);
  const { llm } = gateway({ openrouter: reply("ok") }, { database: brokenDb });
  assert.equal((await ask(llm)).text, "ok");
  assert.match(logs(), /\[llm\] could not count usage for openrouter: db down/);
});

test("without any key it reports itself as not configured and throws a 503", async () => {
  const { llm } = gateway({}, { env: {} });
  assert.equal(llm.isConfigured(), false);
  await assert.rejects(ask(llm), { status: 503, code: "llm_unavailable" });
});

test("Ollama is last, needs OLLAMA_MODEL and is never used in production", async (t) => {
  captureLogs(t);
  const local = { OLLAMA_MODEL: "qwen3:4b", OLLAMA_URL: "http://127.0.0.1:11434/" };
  const { llm, calls } = gateway({ openrouter: failure(429), 11434: reply("local") }, { env: { OPENROUTER_API_KEY: "sk-or-secret-1", ...local } });
  assert.equal((await ask(llm)).provider, "ollama");
  assert.equal(calls[1].url, "http://127.0.0.1:11434/v1/chat/completions");
  assert.equal(calls[1].headers.Authorization, undefined);
  assert.equal(gateway({}, { env: { ...local, NODE_ENV: "production" } }).llm.isConfigured(), false);
});

test("the token limit leaves room for thinking, and model overrides are used", async (t) => {
  captureLogs(t);
  const env = { ...KEYS, GROQ_MODEL: "qwen/qwen3.8-27b" };
  const { llm, calls } = gateway({ openrouter: failure(429), groq: reply("ok") }, { env });
  await llm.complete({ messages: MESSAGES, maxTokens: 500 });
  assert.ok(calls[0].body.max_tokens > 500 + calls[0].body.reasoning.max_tokens);
  assert.equal(calls[1].body.model, "qwen/qwen3.8-27b");
  assert.equal("reasoning_effort" in calls[1].body, false);
});
