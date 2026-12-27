import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { evaluateAnswers } from "../../eval/lib/commands.js";
import { createTestDb } from "../helpers/db.js";
import { createFakeEmbedder, createFakeReranker } from "../helpers/fakes.js";
import { addDocument, addSource, addUser } from "../helpers/seed.js";

/**
 * The nightly job runs `--answers --save` with DATABASE_URL set to production.
 * The whole command runs here against a local stand-in for the model.
 */
const options = { skip: process.env.TEST_DATABASE_URL ? false : "needs TEST_DATABASE_URL" };
const env = { ...process.env };
let production;
let stub;
let cache;
let replyWith;
const prompts = [];

const answerFor = (system) => {
  if (system.includes("Split the answer")) return JSON.stringify({ claims: ["One.", "Two."] });
  if (system.includes("numbered claim")) return JSON.stringify({ verdicts: [{ claim: 1, supported: true }, { claim: 2, supported: false }] });
  return "It says so here. [1]";
};

before(async () => {
  if (options.skip) return;
  cache = await mkdtemp(join(tmpdir(), "answers-cache-"));
  production = await createTestDb();
  const source = await addSource(production);
  await addUser(production, { email: "real@x.com" });
  await addDocument(production, { sourceId: source.id, principals: ["anyone"], passages: ["A real document."] });
  await production.query("insert into query_log (question, outcome) values ('a real question', 'refused')");

  stub = createServer(async (req, res) => {
    const body = JSON.parse(await new Response(req).text());
    prompts.push(body.messages);
    if (replyWith === "nothing") return res.writeHead(429).end();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ model: "stub", choices: [{ message: { content: answerFor(body.messages[0].content) } }] }));
  });
  await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
  const { rows } = await production.query("select current_database() as name");
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.pathname = `/${rows[0].name}`;
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    OLLAMA_URL: `http://127.0.0.1:${stub.address().port}`,
    OLLAMA_MODEL: "stub",
    OPENROUTER_API_KEY: "",
    GROQ_API_KEY: "",
    GEMINI_API_KEY: "",
  });
});
after(async () => {
  process.env = env;
  if (options.skip) return;
  await new Promise((resolve) => stub.close(resolve));
  await production.close();
  await rm(cache, { recursive: true, force: true });
});

async function rowCounts() {
  const { rows } = await production.query("select tablename from pg_tables where schemaname = 'public' order by 1");
  const counts = {};
  for (const { tablename } of rows) {
    counts[tablename] = (await production.query(`select count(*)::int as n from "${tablename}"`)).rows[0].n;
  }
  return counts;
}

const run = (save) =>
  evaluateAnswers(
    { limit: 2, save },
    {
      scratch: { embedder: createFakeEmbedder(), reranker: createFakeReranker() },
      cache: { dir: pathToFileURL(`${cache}/`), sleep: async () => {} },
    },
  );

test("a used-up quota writes nothing and is not a failure", options, async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "warn", () => {});
  const before = await rowCounts();
  replyWith = "nothing";
  assert.equal(await run(true), 0);
  assert.deepEqual(await rowCounts(), before);
});

test("--save adds one eval_runs row to the production database and touches nothing else", options, async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "warn", () => {});
  const before = await rowCounts();
  replyWith = "answers";
  assert.equal(await run(true), 0);
  assert.deepEqual(await rowCounts(), { ...before, eval_runs: before.eval_runs + 1 });
  const { rows } = await production.query("select version, kind, label, metrics from eval_runs");
  assert.deepEqual([rows[0].version, rows[0].kind], ["v2", "answers"]);
  assert.match(rows[0].label, /RAGAS-style/);
  assert.ok(rows[0].metrics.questions === 2);
});

test("the real documents of the production database are never sent to the model", options, () => {
  assert.ok(prompts.length > 0);
  assert.ok(!JSON.stringify(prompts).includes("A real document."));
});
