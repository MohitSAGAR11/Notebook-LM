import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { loadCorpus } from "../../eval/loadCorpus.js";
import { seedDemo } from "../../src/demo/seed.js";
import { ingestDocument } from "../../src/ingest/ingestDocument.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { createFakeEmbedder, testCtx } from "../helpers/fakes.js";
import { addDocument, addMember, addSource, addUser } from "../helpers/seed.js";
import { count, snapshot, visibleIds } from "./stored.js";

/** Four documents are enough to test what happens when the manifest changes. */
const KEPT = ["leave-policy-2024", "travel-policy", "salary-bands-2026", "support-account-on-hold"];
const whole = loadCorpus();
const corpus = { ...whole, documents: whole.documents.filter((doc) => KEPT.includes(doc.id)) };
const emailOf = (key) => corpus.personas.find((persona) => persona.key === key).email;
const editDocument = (id, change) => ({
  ...corpus,
  documents: corpus.documents.map((doc) => (doc.id === id ? { ...doc, ...change(doc) } : doc)),
});

let db;
let ctx;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(async () => {
  await resetDb(db);
  ctx = testCtx({ db, embedder: createFakeEmbedder() });
});

test("two servers starting together make one demo company", async () => {
  await Promise.all([seedDemo(ctx, { corpus }), seedDemo(ctx, { corpus })]);
  assert.equal(await count(db, "select count(*)::int as n from sources"), 1);
  assert.equal(await count(db, "select count(*)::int as n from documents"), corpus.documents.length);
  assert.equal(await count(db, "select count(*)::int as n from users"), corpus.personas.length + corpus.staff.length);
  assert.equal(await count(db, "select max(n)::int as n from (select count(*) as n from query_log group by question) q"), 9);
});

test("documents, people and memberships that left the manifest are removed", async () => {
  await seedDemo(ctx, { corpus });
  assert.ok((await visibleIds(ctx, emailOf("hr"))).includes("salary-bands-2026"));
  const smaller = {
    ...corpus,
    documents: corpus.documents.filter((doc) => doc.id !== "travel-policy"),
    staff: corpus.staff.slice(1),
    personas: corpus.personas.map((p) => (p.key === "hr" ? { ...p, memberships: [] } : p)),
  };
  const { stats } = await seedDemo(ctx, { corpus: smaller });
  assert.equal(stats.removed, 1);
  assert.equal(await count(db, "select count(*)::int as n from documents where external_id = 'travel-policy'"), 0);
  assert.equal(await count(db, "select count(*)::int as n from users where email = $1", [corpus.staff[0].email]), 0);
  assert.deepEqual(await visibleIds(ctx, emailOf("hr")), ["leave-policy-2024"], "HR lost its groups, so it lost the pay bands");
});

test("an edited document is updated, and only its new passage is embedded", async () => {
  await seedDemo(ctx, { corpus });
  const added = { heading: "New", page: null, text: "A new paragraph." };
  const edited = editDocument("travel-policy", (doc) => ({ sections: [...doc.sections, added] }));
  const { stats } = await seedDemo(ctx, { corpus: edited });
  assert.deepEqual(stats, { added: 0, updated: 1, removed: 0, unchanged: 3, embedded: 1, restricted: 0 });
});

test("tightened access applies without any change to the text", async () => {
  await seedDemo(ctx, { corpus });
  assert.ok((await visibleIds(ctx, emailOf("intern"))).includes("travel-policy"));
  const tightened = editDocument("travel-policy", () => ({ access: ["group:finance@brightpine.example"] }));
  await seedDemo(ctx, { corpus: tightened });
  assert.ok(!(await visibleIds(ctx, emailOf("intern"))).includes("travel-policy"));
  assert.ok((await visibleIds(ctx, emailOf("finance"))).includes("travel-policy"));
});

test("a grant that was added by hand is taken away again", async () => {
  await seedDemo(ctx, { corpus });
  await db.query(
    `insert into document_acl (document_id, principal)
     select id, 'domain:brightpine.example' from documents where external_id = 'salary-bands-2026'`,
  );
  assert.ok((await visibleIds(ctx, emailOf("intern"))).includes("salary-bands-2026"));
  await seedDemo(ctx, { corpus });
  assert.ok(!(await visibleIds(ctx, emailOf("intern"))).includes("salary-bands-2026"));
});

test("other sources, people and questions are left alone", async () => {
  const source = await addSource(db, { connector: "drive", name: "Real drive" });
  await addDocument(db, { sourceId: source.id, title: "Real file", principals: ["user:a@real.example"], passages: ["hello"] });
  await addMember(db, { sourceId: source.id, email: "a@real.example", principal: "group:team@real.example" });
  const user = await addUser(db, { email: "a@real.example" });
  await db.query("insert into query_log (user_id, question, outcome) values ($1, 'A real question', 'refused')", [user.id]);
  await db.query("insert into query_log (is_demo, question, outcome) values (true, 'A visitor asked this', 'refused')");
  const earlier = await snapshot(db);
  await seedDemo(ctx, { corpus });
  const later = await snapshot(db);
  for (const [table, rows] of Object.entries(earlier)) {
    for (const row of rows) assert.ok(later[table].includes(row), `${table} row changed: ${row}`);
  }
});

test("a failed document stops the seed loudly, and the source doesn't look synced", async () => {
  const failing = async (context, input) => {
    if (input.externalId === "travel-policy") throw new Error("disk full");
    return ingestDocument(context, input);
  };
  await assert.rejects(seedDemo(ctx, { corpus, ingest: failing }), /disk full/);
  assert.equal(await count(db, "select count(*)::int as n from sources where last_synced_at is not null"), 0);
});

test("every document goes through the ingest function, with its access", async () => {
  const seen = [];
  const standIn = async (_ctx, input) => {
    seen.push(input);
    return { documentId: "x", changed: true, embedded: 1, kept: 0, removed: 0 };
  };
  await seedDemo(ctx, { corpus, ingest: standIn });
  assert.deepEqual(seen.map((input) => input.externalId), corpus.documents.map((doc) => doc.id));
  for (const [i, input] of seen.entries()) {
    assert.deepEqual(input.access, { principals: corpus.documents[i].access, status: "ok", note: null });
    assert.match(input.contentHash, /^[0-9a-f]{64}$/);
  }
});
