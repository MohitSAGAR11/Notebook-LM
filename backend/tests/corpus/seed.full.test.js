import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { loadCorpus, loadQuestions } from "../../eval/loadCorpus.js";
import { checkAudience } from "../../src/actions/audience.js";
import { createSlackSimulator } from "../../src/connectors/slack/simulator.js";
import { seedDemo } from "../../src/demo/seed.js";
import { knowledgeGaps } from "../../src/quality/read.js";
import { createTestDb } from "../helpers/db.js";
import { createFakeEmbedder, testCtx } from "../helpers/fakes.js";
import { canSee } from "./access.js";
import { count, snapshot, visibleIds } from "./stored.js";

/** The whole demo company, seeded once. These tests only read, except the last. */
const corpus = loadCorpus();
let db;
let ctx;
let stats;

before(async () => {
  db = await createTestDb();
  ctx = testCtx({ db, embedder: createFakeEmbedder() });
  ({ stats } = await seedDemo(ctx));
});
after(() => db.close());

test("each persona sees exactly what the manifest says", async () => {
  assert.equal(stats.added, corpus.documents.length);
  assert.equal(await count(db, "select count(*)::int as n from documents where chunk_count = 0"), 0);
  for (const persona of corpus.personas) {
    const expected = corpus.documents.filter((doc) => canSee(persona, doc)).map((doc) => doc.id).sort();
    assert.deepEqual(await visibleIds(ctx, persona.email), expected, persona.key);
    assert.ok(expected.length < corpus.documents.length, `${persona.key} sees everything`);
  }
});

test("nothing is public or admin-only, and only the four personas are personas", async () => {
  assert.equal(await count(db, "select count(*)::int as n from document_acl where principal in ('anyone', 'admin')"), 0);
  const { rows } = await db.query("select persona_key as key from users where persona_key is not null order by 1");
  assert.deepEqual(rows.map((row) => row.key), ["ceo", "finance", "hr", "intern"]);
});

test("a colleague in a channel can read company-wide documents but no restricted ones", async () => {
  const mabel = await visibleIds(ctx, "mabel.oxtoby@brightpine.example"); // in #support, no groups
  assert.ok(mabel.includes("returns-policy"));
  assert.ok(!mabel.includes("credit-control-procedure"));
});

test("threads carry what the Slack action needs", async () => {
  const { rows } = await db.query("select metadata from documents where kind = 'thread'");
  assert.equal(rows.length, 8);
  for (const { metadata } of rows) {
    assert.equal(metadata.teamId, "demo");
    assert.ok(metadata.channelId && metadata.channelName && metadata.author && metadata.excerpt);
    assert.equal(metadata.threadTs, metadata.messageTs[0]);
  }
  const { rows: sources } = await db.query("select connector, config from sources");
  assert.equal(sources.length, 1);
  assert.equal(sources[0].connector, "demo");
  assert.deepEqual(sources[0].config.channels, corpus.channels.map(({ id, name }) => ({ id, name })));
});

test("a reply in #support may cite the returns policy, but not the credit rules the interns there can't see", async () => {
  const { rows: documents } = await db.query("select id, external_id from documents");
  const idOf = (externalId) => documents.find((doc) => doc.external_id === externalId).id;
  const { rows: sources } = await db.query("select * from sources");
  const withSlack = { ...ctx, slackClientFor: (source) => createSlackSimulator(ctx, source) };
  const check = (externalId) =>
    checkAudience(withSlack, { source: sources[0], channelId: "C0SUPPORT", documentIds: [idOf(externalId)] });
  assert.equal((await check("returns-policy")).ok, true);
  const blocked = await check("credit-control-procedure");
  assert.equal(blocked.ok, false);
  assert.deepEqual(blocked.blockedDocuments, ["Credit Control Procedure"]);
});

test("sample gaps are the unanswerable questions, marked as samples, with varied counts", async () => {
  const { gaps, isSample } = await knowledgeGaps(ctx, { user: { id: null, isDemo: true, isAdmin: false } });
  const expected = loadQuestions().filter((q) => q.type === "unanswerable").map((q) => q.question);
  assert.equal(isSample, true);
  assert.deepEqual(gaps.map((g) => g.question).sort(), expected.sort());
  assert.ok(new Set(gaps.map((g) => g.count)).size > 3);
  const others = "select count(*)::int as n from query_log where not (is_sample and is_demo and outcome = 'refused')";
  assert.equal(await count(db, others), 0);
  assert.equal(await count(db, "select count(*)::int as n from query_log where created_at > now()"), 0);
});

test("seeding again changes nothing and embeds nothing", async () => {
  const first = await snapshot(db);
  const embedded = ctx.embedder.calls.texts;
  const { stats: again } = await seedDemo(ctx);
  assert.deepEqual(await snapshot(db), first);
  assert.equal(ctx.embedder.calls.texts, embedded);
  const nothing = { added: 0, updated: 0, removed: 0, embedded: 0, restricted: 0 };
  assert.deepEqual(again, { ...nothing, unchanged: corpus.documents.length });
});
