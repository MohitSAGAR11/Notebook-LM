import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createSearch, LABELS, retrievalMetrics, runRetrieval, toPerQuestion } from "../../eval/lib/retrieval.js";
import { createScratch } from "../../eval/lib/scratch.js";
import { createFakeEmbedder, createFakeReranker } from "../helpers/fakes.js";
import { corpus, questions } from "./fixture.js";

let scratch;
const open = (over = {}) => createScratch(corpus, { embedder: createFakeEmbedder(), reranker: createFakeReranker(), ...over });
before(async () => (scratch = await open()));
after(() => scratch.close());

for (const version of ["v1", "v2", "v2-small"]) {
  test(`${version} is scored on the questions and only sees what the asker may see`, async () => {
    const search = await createSearch(version, scratch.ctx, corpus);
    const rows = await runRetrieval({ questions, personas: corpus.personas, search });
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
    assert.equal(byId.leave.hitAny, true);
    assert.equal(byId.salary.hitAny, true, "HR may see the salary bands");
    assert.ok(!byId["salary-intern"].found.includes("salaries"));
    const metrics = retrievalMetrics(version, rows);
    assert.equal(metrics.questions, 2);
    assert.equal(metrics.unanswerableQuestions, 2);
    assert.equal(metrics.refusal === undefined, version !== "v2");
  });
}

test("v2-small never calls the reranker and v2 always does, whatever this machine's own setting", async (t) => {
  let calls = 0;
  const counting = createFakeReranker();
  const other = await open({ reranker: { ...counting, score: (...args) => (calls += 1) && counting.score(...args) } });
  t.after(() => other.close());
  const callsFor = async (version, rerankEnabled) => {
    calls = 0;
    const search = await createSearch(version, { ...other.ctx, config: { ...other.ctx.config, rerankEnabled } }, corpus);
    const { topScore } = await search(questions[0], corpus.personas[0]);
    return { calls, hasScore: topScore !== null };
  };
  for (const setting of [true, false]) {
    assert.deepEqual(await callsFor("v2-small", setting), { calls: 0, hasScore: false });
    assert.deepEqual(await callsFor("v2", setting), { calls: 1, hasScore: true });
  }
});

test("the label of v2-small says there is no reranker and that the free server runs it", () => {
  assert.match(LABELS["v2-small"], /free server/);
  assert.match(LABELS["v2-small"], /without the reranker/);
});

test("a scratch database starts without sample conflicts, so a scan can't count them as its own", async () => {
  const { rows } = await scratch.ctx.db.query("select id from conflicts");
  assert.equal(rows.length, 0);
});

test("two identical runs give identical rows, so only the date and latency can differ", async () => {
  const search = await createSearch("v2", scratch.ctx, corpus);
  const once = async () => toPerQuestion(await runRetrieval({ questions, personas: corpus.personas, search }));
  assert.deepEqual(await once(), await once());
});

test("a failing reranker stops the run instead of being measured as v2", async (t) => {
  t.mock.method(console, "warn", () => {});
  const broken = { score: async () => { throw new Error("no model"); }, warmUp: async () => {} };
  const other = await open({ reranker: broken });
  t.after(() => other.close());
  const search = await createSearch("v2", other.ctx, corpus);
  await assert.rejects(runRetrieval({ questions, personas: corpus.personas, search }), /would not measure v2/);
});
