import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { ingestDocument, setDocumentAccess } from "../../src/ingest/ingestDocument.js";
import { searchChunks } from "../../src/search/searchChunks.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testConfig, testCtx } from "../helpers/fakes.js";
import { addDocument, addSource } from "../helpers/seed.js";

let db;
let source;
let ctx;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(async () => {
  await resetDb(db);
  source = await addSource(db, { connector: "drive" });
  ctx = testCtx({ db });
});

const INTERN = ["user:intern@x.com", "domain:x.com"];
const HR = ["user:hr@x.com", "domain:x.com", "group:hr@x.com"];

const add = (title, principals, ...passages) => addDocument(db, { sourceId: source.id, title, principals, passages });
const search = (principals, query, options = {}) => searchChunks(ctx, { principals, query, ...options });
const titles = (passages) => passages.map((p) => p.title);

function captureWarnings(t) {
  const messages = [];
  t.mock.method(console, "warn", (message) => messages.push(message));
  return messages;
}

test("a hidden document never appears, even when it is by far the best match", async () => {
  const question = "What is the salary of the finance director?";
  await add("Director salary", ["group:hr@x.com"], "The salary of the finance director is 180000 dollars.", question);
  await add("Canteen menu", ["domain:x.com"], "Soup is served on Monday.");

  for (const config of [testConfig(), testConfig({ RERANK_ENABLED: "false" })]) {
    ctx = testCtx({ db, config });
    const { passages, candidates } = await search(INTERN, question, { limit: 5, candidates: 50 });
    assert.deepEqual(titles(passages), ["Canteen menu"]);
    assert.deepEqual(titles(candidates), ["Canteen menu"]);
    assert.ok(!JSON.stringify([passages, candidates]).includes("180000"));

    const forHr = await search(HR, question);
    assert.equal(forHr.passages[0].title, "Director salary");
  }
});

test("hidden documents don't use up search slots or shift ranks", async () => {
  for (let i = 0; i < 60; i++) await add(`Secret ${i}`, ["user:ceo@x.com"], "Holiday allowance for contractors.");
  await add("Handbook", ["domain:x.com"], "Contractors have no holiday allowance.");
  const { passages } = await search(INTERN, "holiday allowance for contractors");
  assert.deepEqual(titles(passages), ["Handbook"]);
  assert.equal(passages[0].vectorRank, 1);
  assert.equal(passages[0].textRank, 1);
});

test("passages that match the words equally well are ordered by meaning, not by chance", async () => {
  // Every passage shares one word with the question, so the word search can't tell them apart.
  const passages = Array.from({ length: 9 }, (_, i) => `Kestrel ${"filler ".repeat(i + 1)}`.trim());
  await add("Birds", ["domain:x.com"], ...passages.toReversed());
  const { candidates } = await search(INTERN, "kestrel", { limit: 9 });
  assert.deepEqual(candidates.map((p) => p.textRank), candidates.map((p) => p.vectorRank));
  assert.deepEqual(candidates.map((p) => p.vectorRank), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test("identical passages in one document keep the document's order", async () => {
  await add("Birds", ["domain:x.com"], ...Array(9).fill("Kestrel nest."));
  const { candidates } = await search(INTERN, "kestrel", { limit: 9 });
  assert.deepEqual(candidates.map((p) => p.chunkIndex), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
});

test("the reranker is never shown a hidden passage", async () => {
  await add("Hidden", ["group:hr@x.com"], "Severance terms for the merger.");
  await add("Open", ["domain:x.com"], "Merger announcement.");
  const seen = [];
  const reranker = { score: async (_query, texts) => (seen.push(...texts), texts.map(() => 0)) };
  await searchChunks({ ...ctx, reranker }, { principals: INTERN, query: "severance merger" });
  assert.equal(seen.length, 1);
  assert.match(seen[0], /announcement/);
});

test("removing one grant changes the very next search", async () => {
  const doc = await add("Pay bands", ["user:intern@x.com", "group:hr@x.com"], "Band three pays 60000 dollars.");
  assert.deepEqual(titles((await search(INTERN, "What does band three pay?")).passages), ["Pay bands"]);
  await db.query("delete from document_acl where document_id = $1 and principal = 'user:intern@x.com'", [doc.id]);
  assert.deepEqual((await search(INTERN, "What does band three pay?")).candidates, []);
  assert.deepEqual(titles((await search(HR, "What does band three pay?")).passages), ["Pay bands"]);
});

test("a document with unreadable permissions reaches admins only", async () => {
  const { documentId } = await ingestDocument(ctx, {
    sourceId: source.id,
    externalId: "f1",
    kind: "file",
    title: "Board notes",
    contentHash: "h1",
    sections: [{ heading: null, page: null, text: "The board approved the budget." }],
    access: { principals: ["domain:x.com", "anyone"], status: "unreadable", note: "Unknown group." },
  });
  const ask = async (principals) => titles((await search(principals, "board budget")).passages);
  assert.deepEqual(await ask([...INTERN, "anyone"]), []);
  assert.deepEqual(await ask(["user:boss@x.com", "admin"]), ["Board notes"]);
  await setDocumentAccess(ctx, { documentId, access: { principals: [], status: "ok", note: null } });
  assert.deepEqual(await ask([...INTERN, "anyone", "admin"]), []);
});

test("searching without principals throws before anything is read", async () => {
  await add("Open", ["anyone"], "Hello there.");
  const untouched = { ...ctx, db: { query: () => assert.fail("the database was read") } };
  for (const principals of [[], undefined, null, "anyone", [""], [null]]) {
    await assert.rejects(searchChunks(untouched, { principals, query: "hello" }), /without a list of principals/);
  }
});

test("a principal is matched exactly, not as a pattern", async () => {
  await add("Hidden", ["user:ceo@x.com"], "Hello from the board.");
  for (const principal of ["%", "user:%", "user:ceo@x.co", "USER:ceo@x.com", "user:ceo@x.com ", "{user:ceo@x.com}"]) {
    assert.deepEqual((await search([principal], "hello board")).candidates, [], principal);
  }
});

test("characters that mean something to SQL or full-text search are harmless", async () => {
  await add("Travel policy", ["domain:x.com"], "Hotels cost up to 180 dollars.");
  await add("Hidden", ["group:hr@x.com"], "Hotels for executives.");
  const questions = [
    "hotels'; drop table chunks; --",
    "hotels') or true --",
    "hotels & | ! ( ) <-> :* 'x' \\ \"quoted\"",
    "!hotels",
    "hotels:*",
    "-hotels OR anything",
    "http://x.com/?a=1&b=2 hotels",
    "hotels \u0000 $1 $2 %s {} []",
    "'''''",
    "it's \\\\server\\share\\hotels.txt or c:\\temp\\o'hotels\\ hotels",
    "🏨 hotels 酒店",
    "hotels ".repeat(500),
  ];
  for (const question of questions) {
    const { candidates } = await search(INTERN, question);
    assert.deepEqual(titles(candidates), ["Travel policy"], question.slice(0, 60));
  }
});

test("a natural question finds a passage that shares only some of its words", async () => {
  await add("Notes", ["anyone"], "Contractors are not covered by the pension scheme.");
  const { passages } = await search(["anyone"], "Could you tell me whether our contractors get anything?");
  assert.equal(passages[0].textRank, 1);
});

test("a rare word counts for more than several common ones", async () => {
  for (let i = 0; i < 6; i++) await add(`Rules ${i}`, ["anyone"], "Every store order needs a manager.");
  await add("Notice", ["anyone"], "Batch TL2604 overheats.");
  const { candidates } = await search(["anyone"], "store order with TL2604");
  assert.equal(candidates.find((p) => p.textRank === 1).title, "Notice");
});

test("words in hidden documents don't change the scores of visible ones", async () => {
  await add("One", ["anyone"], "The rare walrus.");
  await add("Two", ["anyone"], "A common order.");
  await add("Three", ["anyone"], "Another common order.");
  const question = "walrus order";
  const before = (await search(["anyone"], question)).candidates;
  for (let i = 0; i < 20; i++) await add(`Hidden ${i}`, ["user:ceo@x.com"], "Walrus walrus walrus.");
  assert.deepEqual((await search(["anyone"], question)).candidates, before);
});

test("words in the title help find the document's passages", async () => {
  await add("Parental leave guide", ["anyone"], "Give four weeks of notice.");
  await add("Fire drill", ["anyone"], "Leave by the nearest exit.");
  const { passages } = await search(["anyone"], "parental");
  assert.equal(passages[0].title, "Parental leave guide");
  assert.equal(passages.find((p) => p.title === "Fire drill").textRank, null);
});

test("a question made only of stop words falls back to vector search", async () => {
  await add("Notes", ["anyone"], "Who is on call this week.");
  const { passages } = await search(["anyone"], "who is it?");
  assert.equal(passages.length, 1);
  assert.equal(passages[0].textRank, null);
  assert.equal(passages[0].vectorRank, 1);
});

test("an empty question is refused", async () => {
  for (const query of ["", "  \n ", "\u0000", undefined, 7]) {
    await assert.rejects(search(INTERN, query), (err) => err.status === 400);
  }
});

test("a passage found by both searches beats one found by either alone, and scores add up", async () => {
  ctx = testCtx({ db, config: testConfig({ RERANK_ENABLED: "false" }) });
  await add("Both", ["anyone"], "Refund window is thirty days.");
  await add("Neither", ["anyone"], "Boots come in brown.");
  const { passages, timings } = await search(["anyone"], "refund window");
  assert.equal(passages[0].title, "Both");
  assert.ok(Math.abs(passages[0].rrfScore - 1.5 / 61) < 1e-9);
  assert.equal(passages[1].textRank, null);
  assert.ok(Math.abs(passages[1].rrfScore - 1 / 62) < 1e-9);
  assert.equal(passages[0].rerankScore, null);
  for (const key of ["embedMs", "searchMs", "rerankMs"]) assert.ok(Number.isFinite(timings[key]), key);
});

test("a passage carries every field of the contract", async () => {
  await ingestDocument(ctx, {
    sourceId: source.id,
    externalId: "f1",
    kind: "file",
    title: "Handbook",
    url: "https://files.example/1",
    contentHash: "h1",
    sourceUpdatedAt: "2026-03-01T09:00:00Z",
    sections: [{ heading: "Leave", page: 4, text: "Everyone gets 25 days." }],
    access: { principals: ["anyone"], status: "ok", note: null },
  });
  const { passages, candidates } = await search(["anyone"], "how many days of leave");
  const [{ chunkId, documentId, vectorScore, rrfScore, rerankScore, ...rest }] = passages;
  assert.match(chunkId, /^[0-9a-f-]{36}$/);
  assert.match(documentId, /^[0-9a-f-]{36}$/);
  for (const score of [vectorScore, rrfScore, rerankScore]) assert.equal(typeof score, "number");
  assert.deepEqual(rest, {
    title: "Handbook",
    url: "https://files.example/1",
    connector: "drive",
    kind: "file",
    heading: "Leave",
    page: 4,
    chunkIndex: 0,
    text: "Everyone gets 25 days.",
    updatedAt: new Date("2026-03-01T09:00:00Z"),
    vectorRank: 1,
    textRank: 1,
  });
  assert.deepEqual(candidates, passages);
});

test("the reranker decides the final order", async () => {
  await add("A", ["anyone"], "refund refund refund");
  await add("B", ["anyone"], "refund after thirty days");
  const reranker = { score: async (_query, texts) => texts.map((text) => (text.includes("thirty") ? 5 : -5)) };
  const { passages } = await searchChunks({ ...ctx, reranker }, { principals: ["anyone"], query: "refund" });
  assert.deepEqual(passages.map((p) => [p.title, p.rerankScore]), [["B", 5], ["A", -5]]);
});

test("when the reranker fails the merged order is kept and the failure is logged", async (t) => {
  const warnings = captureWarnings(t);
  await add("A", ["anyone"], "refund window");
  await add("B", ["anyone"], "shipping window");
  const broken = [
    { score: async () => { throw new Error("out of memory"); } },
    { score: async () => [1] },
    { score: async (_query, texts) => texts.map(() => NaN) },
    undefined,
  ];
  for (const [i, reranker] of broken.entries()) {
    const { passages } = await searchChunks({ ...ctx, reranker }, { principals: ["anyone"], query: "refund window" });
    assert.deepEqual(passages.map((p) => [p.title, p.rerankScore]), [["A", null], ["B", null]]);
    assert.equal(warnings.length, i + 1);
    assert.match(warnings[i], /^\[search\] reranking failed/);
  }
});

test("the reranker is not called when it is switched off", async () => {
  await add("A", ["anyone"], "refund window");
  const reranker = { score: () => assert.fail("called") };
  const config = testConfig({ RERANK_ENABLED: "false" });
  const { passages } = await searchChunks({ ...ctx, config, reranker }, { principals: ["anyone"], query: "refund" });
  assert.equal(passages[0].rerankScore, null);
});

test("one long document can't push the other half of a comparison out", async () => {
  const long = Array.from({ length: 45 }, (_, i) => `Refund rule ${i} for European orders and refund timing.`);
  await add("EU refunds", ["anyone"], ...long);
  await add("US refunds", ["anyone"], "American orders: refund within 30 days.");
  const { passages, candidates } = await search(["anyone"], "compare refund timing for European and American orders");
  assert.equal(passages.length, 5);
  assert.ok(titles(passages).includes("US refunds"));
  assert.ok(titles(candidates).includes("US refunds"));
  assert.equal(titles(passages).filter((title) => title === "EU refunds").length, 4);
});

test("limits are respected", async () => {
  for (let i = 0; i < 12; i++) await add(`Doc ${i}`, ["anyone"], `Refund note number ${i}.`);
  const { passages, candidates } = await search(["anyone"], "refund note", { limit: 3, candidates: 8 });
  assert.equal(passages.length, 3);
  assert.equal(candidates.length, 8);
});
