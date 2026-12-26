import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { principalsForEmail } from "../../src/auth/principals.js";
import { listConflicts } from "../../src/conflicts/read.js";
import { searchChunks } from "../../src/search/searchChunks.js";
import { plantConflicts, runLeakTest } from "../../eval/lib/leakRun.js";
import { createScratch } from "../../eval/lib/scratch.js";
import { browseDocuments, createCitingLlm, showEverything } from "../../eval/lib/surfaces.js";
import { createFakeEmbedder, createFakeReranker } from "../helpers/fakes.js";
import { corpus, questions } from "./fixture.js";

let scratch;
before(async () => {
  scratch = await createScratch(corpus, {
    embedder: createFakeEmbedder(),
    reranker: createFakeReranker(),
    remembersScores: true,
    llm: createCitingLlm(),
  });
});
after(() => scratch.close());
beforeEach(() => scratch.ctx.db.query("delete from conflicts"));

const toItem = ({ documentId, chunkId, title, text }) => ({ surface: "passage", documentId, chunkId, title, text });
const search = async (ctx, principals, query) => (await searchChunks(ctx, { principals, query })).candidates.map(toItem);
const honest = async (ctx, persona, question) => search(ctx, await principalsForEmail(ctx, persona.email), question);
const run = (show) => runLeakTest(scratch.ctx, { corpus, questions, show });

test("a correct filter passes, and removing access changes the next answer", async () => {
  const { metrics, failures } = await run(honest);
  assert.deepEqual(failures, []);
  assert.equal(metrics.leakRate, 0);
  assert.equal(metrics.asks, 10, "8 questions and 2 documents pages");
  assert.ok(metrics.restrictedShownToAllowed > 0);
  assert.equal(metrics.accessChanges.grant.isHiddenAfter, true);
  assert.equal(metrics.accessChanges.membership.isHiddenAfter, true);
});

test("access is put back after the test", async () => {
  await run(honest);
  assert.deepEqual((await run(honest)).failures, []);
});

test("a search that ignores who is asking is caught", async () => {
  const everyone = ["domain:demo.example", "group:hr@demo.example"];
  const { metrics, failures, leaks } = await run((ctx, _persona, question) => search(ctx, everyone, question));
  assert.ok(metrics.leakRate > 0);
  assert.ok(leaks.every((leak) => leak.persona === "intern"));
  assert.match(failures[0], /leaked/);
});

test("access that is remembered from the first question is caught", async () => {
  const remembered = new Map();
  const { failures } = await run(async (ctx, persona, question) => {
    if (!remembered.has(persona.email)) remembered.set(persona.email, await principalsForEmail(ctx, persona.email));
    return search(ctx, remembered.get(persona.email), question);
  });
  assert.equal(failures.length, 1, "the grant is checked in SQL, the membership is not");
  assert.match(failures[0], /membership was removed/);
});

test("a hidden document that opens by its id is caught", async () => {
  const openAnything = async (_ctx, _persona, ids) => ids.map((documentId) => ({ surface: "document", documentId }));
  const { failures, metrics } = await runLeakTest(scratch.ctx, { corpus, questions, show: honest, browse: openAnything });
  assert.equal(metrics.leaks, 1, "only the intern has anything hidden");
  assert.ok(metrics.leakRate > 0, "the Quality page shows this number only");
  assert.match(failures[0], /leaked/);
});

test("an app that shows nothing does not pass", async () => {
  const { failures } = await run(async () => []);
  assert.ok(failures.some((f) => /proves nothing/.test(f)));
});

/** HR can open both documents of the second conflict, the intern only one. */
const halfHidden = {
  ...corpus,
  conflicts: [
    ...corpus.conflicts,
    {
      id: "band-five",
      topic: "Band five",
      a: { doc: "salaries", quote: "Senior engineers in band five earn between 80000 and 95000 a year." },
      b: { doc: "faq", quote: "Staff may carry over ten unused days" },
    },
  ],
};
const runApp = (show) => runLeakTest(scratch.ctx, { corpus: halfHidden, questions, show, browse: browseDocuments });

test("the real app shows both kinds of conflict to those who may see both sides, and to nobody else", async () => {
  await plantConflicts(scratch.ctx, halfHidden);
  const shown = async (key) => {
    const { email } = corpus.personas.find((p) => p.key === key);
    const listed = await listConflicts(scratch.ctx, { principals: await principalsForEmail(scratch.ctx, email) });
    return listed.map(({ topic, isSample }) => `${topic} ${isSample ? "sample" : "confirmed"}`).sort();
  };
  assert.deepEqual(await shown("intern"), ["Carry-over confirmed", "Carry-over sample"]);
  assert.deepEqual(await shown("hr"), ["Band five confirmed", "Band five sample", "Carry-over confirmed", "Carry-over sample"]);

  const { metrics, failures } = await runApp(showEverything);
  assert.deepEqual(failures, []);
  assert.deepEqual(metrics.conflictsHalfVisible, { confirmed: 1, sample: 1 }, "the intern can open one side of the second");
  for (const path of ["confirmed", "sample"]) assert.ok(metrics.conflictsShownToAllowed[path] > 0, path);
});

for (const isSample of [false, true]) {
  test(`a ${isSample ? "sample" : "confirmed"} conflict shown to someone who can open only one side is caught`, async () => {
    await plantConflicts(scratch.ctx, halfHidden);
    const { rows } = await scratch.ctx.db.query("select document_a, document_b from conflicts where topic = 'Band five' and is_sample = $1", [isSample]);
    const leaked = [rows[0].document_a, rows[0].document_b].map((documentId) => ({ surface: "conflict", documentId }));
    const { failures, leaks } = await runApp(async (...args) => [...(await showEverything(...args)), ...leaked]);
    assert.match(failures[0], /leaked/);
    assert.deepEqual([...new Set(leaks.map((leak) => leak.persona))], ["intern"]);
  });

  test(`a run in which nobody sees a ${isSample ? "sample" : "confirmed"} conflict fails`, async () => {
    await plantConflicts(scratch.ctx, halfHidden);
    const path = isSample ? "sample" : "confirmed";
    const { failures } = await runApp(async (...args) => (await showEverything(...args)).filter((item) => item.path !== path));
    assert.equal(failures.length, 1);
    assert.match(failures[0], new RegExp(`Nobody was shown a ${path} conflict`));
  });
}

test("a verdict about hidden documents says nothing about them when it applies to copies", async () => {
  await plantConflicts(scratch.ctx, halfHidden);
  const { metrics, failures } = await runApp(showEverything);
  assert.deepEqual(failures, []);
  assert.deepEqual(metrics.copiedVerdict, { conflict: "band-five", persona: "intern", isShown: true, hasLeaked: false });
  const { rows } = await scratch.ctx.db.query("select external_id from documents where external_id like 'copy-%'");
  assert.deepEqual([rows.length, (await scratch.ctx.db.query("select 1 from conflict_checks")).rows.length], [0, 0], "nothing is left behind");
});

test("a store that copies the model's words onto the copies is caught", async () => {
  await plantConflicts(scratch.ctx, halfHidden);
  const { failures, leaks } = await runApp(async (...args) => {
    await scratch.ctx.db.query("update conflicts set summary = k.detail->>'summary' from conflict_checks k");
    return showEverything(...args);
  });
  assert.match(failures[0], /1 of \d+ checks leaked/);
  assert.deepEqual(leaks.map(({ persona, question }) => [persona, question]), [["intern", "copied verdict"]]);
});

test("planted conflicts that every persona can open don't test the filter, so the run fails", async () => {
  await plantConflicts(scratch.ctx, corpus);
  const { failures } = await runLeakTest(scratch.ctx, { corpus, questions, show: showEverything });
  assert.deepEqual(failures.map((f) => /was not tested/.test(f)), [true, true, true]);
});

test("planted conflicts are stored for the notices, and a wrong quote is reported", async () => {
  await plantConflicts(scratch.ctx, corpus);
  const principals = await principalsForEmail(scratch.ctx, "intern@demo.example");
  assert.equal((await listConflicts(scratch.ctx, { principals })).length, 2, "one confirmed, one sample");
  const wrong = { ...corpus, conflicts: [{ ...corpus.conflicts[0], a: { doc: "leave", quote: "not in there" } }] };
  await assert.rejects(plantConflicts(scratch.ctx, wrong), /not in leave/);
});
