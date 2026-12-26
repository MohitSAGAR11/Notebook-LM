import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { canSee } from "../../eval/lib/leak.js";
import { loadCorpus } from "../../eval/loadCorpus.js";
import { principalsForEmail } from "../../src/auth/principals.js";
import { listConflicts } from "../../src/conflicts/read.js";
import { scanConflicts } from "../../src/conflicts/scan.js";
import { readFoundConflicts } from "../../src/demo/sampleConflicts.js";
import { seedDemo } from "../../src/demo/seed.js";
import { corpus } from "../eval/fixture.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { createFakeEmbedder, createFakeLlm, testCtx } from "../helpers/fakes.js";
import { addUser } from "../helpers/seed.js";

const FIVE = "Staff may carry over five unused days of leave into the next calendar year.";
const TEN = "Staff may carry over ten unused days of leave into the next calendar year.";
/** The fixture's contradiction with whole sentences as quotes, as in the real manifest. */
const company = {
  ...corpus,
  conflicts: [{ ...corpus.conflicts[0], a: { doc: "leave", quote: FIVE }, b: { doc: "faq", quote: TEN } }],
};
const FOUND = ["carry-over"];

const YES = JSON.stringify({
  contradicts: true, topic: "Unused leave", summary: "Five or ten days.", claimA: FIVE, claimB: TEN, confidence: 0.9,
});
const STANDS = JSON.stringify({ refuted: false, reason: "Same staff." });
const REFUTED = JSON.stringify({ refuted: true, reason: "Different years." });
const nli = {
  model: "fake-nli",
  score: async (pairs) => pairs.map(() => ({ contradiction: 0.95, entailment: 0.01, neutral: 0.04 })),
};

let db;
let ctx;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(async () => {
  await resetDb(db);
  ctx = testCtx({ db, embedder: createFakeEmbedder() });
});

const start = (foundConflicts = FOUND, from = company) => seedDemo(ctx, { corpus: from, questions: [], foundConflicts });
const scan = (replies) =>
  scanConflicts({ ...ctx, llm: replies ? createFakeLlm(replies) : { isConfigured: () => false } }, { nli });
const stored = async () => (await db.query("select * from conflicts order by id")).rows;
const shownTo = async (email) => listConflicts(ctx, { principals: await principalsForEmail(ctx, email) });

test("a fresh demo shows the contradictions the scan found, as unconfirmed samples", async () => {
  await start();
  const [conflict, ...rest] = await shownTo("intern@demo.example");
  assert.equal(rest.length, 0);
  assert.equal(conflict.stage, "candidate");
  assert.equal(conflict.isSample, true);
  assert.equal(conflict.topic, "Carry-over");
  assert.deepEqual([conflict.a.claim, conflict.b.claim].sort(), [FIVE, TEN]);
  for (const side of [conflict.a, conflict.b]) assert.ok(side.text.includes(side.claim), "the page highlights it in place");
  assert.equal(conflict[conflict.newer].claim, FIVE);
});

test("a contradiction the scan missed is never seeded", async () => {
  await start([]);
  assert.deepEqual(await stored(), []);
});

test("a sample that a newer scan no longer finds is removed", async () => {
  await start();
  await start([]);
  assert.deepEqual(await stored(), []);
});

test("starting again changes nothing", async () => {
  await start();
  const first = await stored();
  await Promise.all([start(), start()]);
  assert.deepEqual(await stored(), first);
});

test("a later scan confirms the sample in place, and a restart keeps that", async () => {
  await start();
  const [{ id }] = await stored();
  await scan([YES, STANDS]);
  await start();
  const [row, ...rest] = await stored();
  assert.equal(rest.length, 0);
  assert.deepEqual([row.id, row.stage, row.topic, row.is_sample], [id, "confirmed", "Unused leave", true]);
});

test("a scan without an LLM doesn't add the pair a second time", async () => {
  await start();
  const first = await stored();
  await scan();
  assert.deepEqual(await stored(), first);
});

test("a finding that is already there becomes a sample instead of a second row", async () => {
  await start([]);
  await scan();
  assert.equal((await stored())[0].is_sample, false);
  await start();
  const rows = await stored();
  assert.deepEqual(rows.map((row) => row.is_sample), [true]);
});

test("a restart keeps a person's decision, even when a newer scan misses the pair", async () => {
  await start();
  const { id } = await addUser(db, { email: "admin@x.com" });
  await db.query("update conflicts set status = 'dismissed', decided_by = $1, decided_at = now()", [id]);
  const decided = await stored();
  await start();
  await start([]);
  assert.deepEqual(await stored(), decided);
});

test("a sample the LLM refuted doesn't come back after a restart", async () => {
  await start();
  await scan([YES, REFUTED]);
  assert.deepEqual(await stored(), []);
  await start();
  assert.deepEqual(await stored(), []);
});

test("a quote that isn't in its document is reported and skipped", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const wrong = { ...company, conflicts: [{ ...company.conflicts[0], a: { doc: "leave", quote: "not in there" } }] };
  await start(FOUND, wrong);
  assert.deepEqual(await stored(), []);
  assert.match(warn.mock.calls[0].arguments[0], /carry-over/);
});

test("in the whole demo company each persona sees the found contradictions between documents they may open", async () => {
  const whole = loadCorpus();
  const found = readFoundConflicts();
  await seedDemo(ctx, { corpus: whole, questions: [] });
  assert.equal((await stored()).length, found.length);
  const documentOf = new Map(whole.documents.map((doc) => [doc.id, doc]));
  for (const persona of whole.personas) {
    const expected = whole.conflicts
      .filter(({ id, a, b }) => found.includes(id) && [a, b].every(({ doc }) => canSee(persona, documentOf.get(doc))))
      .map(({ topic }) => topic);
    const shown = await shownTo(persona.email);
    assert.deepEqual(shown.map(({ topic }) => topic).sort(), expected.sort(), persona.key);
    assert.ok(expected.length > 0, persona.key);
  }
});

test("the committed scan result names planted contradictions only", () => {
  const planted = loadCorpus().conflicts.map(({ id }) => id);
  const found = readFoundConflicts();
  assert.ok(found.length > 0);
  assert.ok(found.every((id) => planted.includes(id)));
});

test("without a committed scan result there are no samples, and the reason is logged", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  assert.deepEqual(readFoundConflicts(new URL("missing.json", import.meta.url)), []);
  assert.match(warn.mock.calls[0].arguments[0], /no sample conflicts/);
});
