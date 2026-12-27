import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createLlm } from "../../src/llm/gateway.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testConfig } from "../helpers/fakes.js";

/** People's own documents go only to providers that don't keep or learn from them. */
const KEYS = { GROQ_API_KEY: "g", GEMINI_API_KEY: "m", OPENROUTER_API_KEY: "o" };

let db;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(() => resetDb(db));

/** Every provider fails, so each one that may be asked is asked. */
async function askedProviders(env, request) {
  const hosts = [];
  const fetchImpl = async (url) => {
    hosts.push(new URL(url).host);
    return new Response("{}", { status: 500 });
  };
  const llm = createLlm({ config: testConfig(env), db, now: () => new Date(), fetchImpl });
  await assert.rejects(llm.complete({ messages: [], ...request }), { code: "llm_unavailable" });
  return hosts;
}

const GROQ = "api.groq.com";
const GEMINI = "generativelanguage.googleapis.com";
const OPENROUTER = "openrouter.ai";

test("a private request goes to Groq only, any other to all of them", async () => {
  assert.deepEqual(await askedProviders(KEYS, { isPrivate: true }), [GROQ]);
  assert.deepEqual(await askedProviders(KEYS, { isPrivate: false }), [GROQ, GEMINI, OPENROUTER]);
  assert.deepEqual(await askedProviders(KEYS, {}), [GROQ, GEMINI, OPENROUTER]);
});

test("without a private provider nothing is sent and nothing is counted", async () => {
  assert.deepEqual(await askedProviders({ GEMINI_API_KEY: "m", OPENROUTER_API_KEY: "o" }, { isPrivate: true }), []);
  assert.deepEqual((await db.query("select * from llm_usage")).rows, []);
});

test("a local model is private", async () => {
  assert.deepEqual(await askedProviders({ OLLAMA_MODEL: "tiny" }, { isPrivate: true }), ["127.0.0.1:11434"]);
});

test("someone who runs their own copy can say which providers are private", async () => {
  const env = { ...KEYS, LLM_PRIVATE_PROVIDERS: "gemini, openrouter" };
  assert.deepEqual(await askedProviders(env, { isPrivate: true }), [GEMINI, OPENROUTER]);
});
