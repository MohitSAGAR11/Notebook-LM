import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, beforeEach, test } from "node:test";
import { importEvalResults } from "../../src/quality/importResults.js";
import { knowledgeGaps, qualityReport } from "../../src/quality/read.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testCtx } from "../helpers/fakes.js";
import { addUser } from "../helpers/seed.js";

let db;
let ctx;
let dir;
before(async () => {
  db = await createTestDb();
  ctx = testCtx({ db, now: () => new Date("2026-12-27T10:00:00Z") });
  dir = await mkdtemp(join(tmpdir(), "eval-results-"));
});
after(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(() => resetDb(db));

const run = (over = {}) => ({
  version: "v2",
  kind: "retrieval",
  label: "v2 retrieval on the demo company",
  createdAt: "2026-12-01T00:00:00.000Z",
  gitSha: "abc1234",
  metrics: { hitRate5: 0.9, mrr: 0.8, questions: 50 },
  perQuestion: [{ id: "q1" }],
  ...over,
});
const addRun = (r) =>
  db.query("insert into eval_runs (version, kind, label, git_sha, metrics, created_at) values ($1, $2, $3, $4, $5, $6)", [
    r.version, r.kind, r.label, r.gitSha, JSON.stringify(r.metrics), r.createdAt,
  ]);

test("the report shows the latest run of each version and kind, with its label unchanged", async () => {
  await addRun(run({ label: "old", createdAt: "2026-11-01T00:00:00Z" }));
  await addRun(run({ label: "v2, newest" }));
  await addRun(run({ version: "v1", label: "v1 retrieval, without its LLM query expansion and reranking" }));
  await addRun(run({ kind: "answers", metrics: { faithfulness: 0.7 } }));
  await addRun(run({ kind: "leak", metrics: { leakRate: 0 } }));
  const report = await qualityReport(ctx);
  assert.deepEqual(
    report.versions.map((v) => [v.version, v.kind, v.label]),
    [
      ["v1", "retrieval", "v1 retrieval, without its LLM query expansion and reranking"],
      ["v2", "answers", "v2 retrieval on the demo company"],
      ["v2", "retrieval", "v2, newest"],
    ],
  );
  assert.equal(report.leak.metrics.leakRate, 0);
  assert.equal(report.conflicts, null, "nothing measured is null, never zero");
  assert.equal(report.versions[0].gitSha, "abc1234");
  assert.equal("perQuestion" in report.versions[0], false);
});

test("an empty database reports nothing measured", async () => {
  const report = await qualityReport(ctx);
  assert.deepEqual([report.versions, report.leak, report.conflicts], [[], null, null]);
});

test("committed results are imported once, however often the server starts", async () => {
  await writeFile(join(dir, "v2-retrieval.json"), JSON.stringify(run()));
  const options = { dir: pathToFileURL(`${dir}/`) };
  assert.equal((await importEvalResults(ctx, options)).imported, 1);
  assert.equal((await importEvalResults(ctx, options)).imported, 0);
  assert.equal((await db.query("select 1 from eval_runs")).rows.length, 1);
});

test("the free server's own result is imported and shown next to v2, not instead of it", async (t) => {
  t.after(() => rm(join(dir, "v2-small-retrieval.json"), { force: true }));
  await writeFile(join(dir, "v2-retrieval.json"), JSON.stringify(run()));
  await writeFile(join(dir, "v2-small-retrieval.json"), JSON.stringify(run({ version: "v2-small", label: "without the reranker" })));
  assert.deepEqual(await importEvalResults(ctx, { dir: pathToFileURL(`${dir}/`) }), { imported: 2, skipped: 0 });
  const { versions } = await qualityReport(ctx);
  assert.deepEqual(versions.map((v) => v.version), ["v2", "v2-small"]);
  assert.equal(versions[1].label, "without the reranker");
});

test("a results file that doesn't fit is reported and doesn't block the others", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  await writeFile(join(dir, "v2-retrieval.json"), JSON.stringify(run()));
  await writeFile(join(dir, "broken.json"), JSON.stringify({ version: "v2" }));
  const result = await importEvalResults(ctx, { dir: pathToFileURL(`${dir}/`) });
  assert.deepEqual([result.imported, result.skipped], [1, 1]);
  assert.match(warn.mock.calls[0].arguments[0], /^\[quality\] broken\.json/);
});

const ask = (user, question, over = {}) => {
  const row = { outcome: "refused", isSample: false, isDemo: Boolean(user?.persona_key), at: "2026-12-10T00:00:00Z", ...over };
  return db.query(
    "insert into query_log (user_id, is_demo, is_sample, question, outcome, created_at) values ($1, $2, $3, $4, $5, $6)",
    [user?.id ?? null, row.isDemo, row.isSample, question, row.outcome, row.at],
  );
};
const asUser = (row, over = {}) => ({ id: row.id, email: row.email, isDemo: Boolean(row.persona_key), isAdmin: false, ...over });

async function people() {
  return {
    ana: await addUser(db, { email: "ana@x.com" }),
    bob: await addUser(db, { email: "bob@x.com" }),
    intern: await addUser(db, { email: "intern@demo.example", personaKey: "intern" }),
  };
}

test("questions that differ only in case, spacing and punctuation are one gap", async () => {
  const { ana } = await people();
  await ask(ana, "Do we have a pet policy?", { at: "2026-12-01T00:00:00Z" });
  await ask(ana, "do we have  a pet policy", { at: "2026-12-05T00:00:00Z" });
  await ask(ana, "What is the dress code?");
  await ask(ana, "What is the leave policy?", { outcome: "answered" });
  const { gaps, isSample } = await knowledgeGaps(ctx, { user: asUser(ana) });
  assert.deepEqual(gaps.map((g) => [g.question, g.count]), [["do we have  a pet policy", 2], ["What is the dress code?", 1]]);
  assert.deepEqual(gaps[0].lastAskedAt, new Date("2026-12-05T00:00:00Z"));
  assert.equal(isSample, false);
});

test("a demo visitor sees only sample questions, never what other visitors typed", async () => {
  const { ana, intern } = await people();
  await ask(null, "Sample: is there a gym?", { isSample: true, isDemo: true });
  await ask(intern, "my private question typed into the demo");
  await ask(ana, "Is Bob being fired?");
  const { gaps, isSample } = await knowledgeGaps(ctx, { user: asUser(intern) });
  assert.deepEqual(gaps.map((g) => g.question), ["Sample: is there a gym?"]);
  assert.equal(isSample, true);
});

test("a demo visitor never gets the admin view, whatever the flags say", async () => {
  const { ana, intern } = await people();
  await ask(ana, "Is Bob being fired?");
  const { gaps } = await knowledgeGaps(ctx, { user: asUser(intern, { isAdmin: true }) });
  assert.deepEqual(gaps, []);
});

test("an admin sees gaps from real people only", async () => {
  const { ana, bob, intern } = await people();
  await ask(ana, "Do we have a pet policy?");
  await ask(bob, "do we have a pet policy");
  await ask(intern, "asdf");
  await ask(null, "Sample: is there a gym?", { isSample: true });
  const { gaps } = await knowledgeGaps(ctx, { user: asUser(ana, { isAdmin: true }) });
  assert.deepEqual(gaps.map((g) => [g.question.toLowerCase().replace("?", ""), g.count]), [["do we have a pet policy", 2]]);
});

test("everyone else sees only their own questions", async () => {
  const { ana, bob } = await people();
  await ask(ana, "Is Bob being fired?");
  const { gaps } = await knowledgeGaps(ctx, { user: asUser(bob) });
  assert.deepEqual(gaps, []);
});

test("gaps without a user are refused", async () => {
  await assert.rejects(knowledgeGaps(ctx, { user: null }), /signed-in/);
});
