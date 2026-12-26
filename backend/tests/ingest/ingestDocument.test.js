import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { ingestDocument, removeDocument, setDocumentAccess } from "../../src/ingest/ingestDocument.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { createFakeEmbedder, testCtx } from "../helpers/fakes.js";
import { addDocument, addSource } from "../helpers/seed.js";

let db;
let source;
let ctx;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(async () => {
  await resetDb(db);
  source = await addSource(db);
  ctx = testCtx({ db });
});

const section = (heading, text, page = null) => ({ heading, page, text });
const LEAVE = section("Leave", "Everyone gets 25 days of paid leave.", 1);
const TRAVEL = section("Travel", "Fly economy on trips under eight hours.", 2);
const PAY = section("Pay", "Salaries are paid on the last Friday.", 3);
const ok = (...principals) => ({ principals, status: "ok", note: null });

const input = (overrides = {}) => ({
  sourceId: source.id,
  externalId: "file-1",
  kind: "file",
  title: "Handbook",
  url: "https://files.example/1",
  mimeType: "text/markdown",
  ownerEmail: "Owner@X.com",
  sections: [LEAVE, TRAVEL],
  contentHash: "v1",
  sourceUpdatedAt: "2026-03-01T09:00:00Z",
  metadata: { size: 10 },
  access: ok("user:a@x.com"),
  ...overrides,
});

const document = async () => (await db.query("select * from documents")).rows[0];
const chunks = async () =>
  (await db.query("select id, chunk_index, heading, page, text, chunk_hash from chunks order by chunk_index")).rows;
const grants = async () =>
  (await db.query("select principal from document_acl order by principal")).rows.map((row) => row.principal);
const idByHeading = (rows) => Object.fromEntries(rows.map((row) => [row.heading, row.id]));

async function addConflict(chunkA, chunkB, documentA, documentB) {
  await db.query(
    `insert into conflicts (chunk_a, chunk_b, document_a, document_b, summary, stage)
     values ($1, $2, $3, $4, 'They disagree.', 'candidate')`,
    [chunkA, chunkB, documentA, documentB],
  );
}
const conflictCount = async () => (await db.query("select 1 from conflicts")).rows.length;

test("a new document is stored with its passages and its permissions", async () => {
  const result = await ingestDocument(ctx, input());
  const doc = await document();
  assert.deepEqual(result, { documentId: doc.id, changed: true, embedded: 2, kept: 0, removed: 0 });
  assert.equal(doc.title, "Handbook");
  assert.equal(doc.owner_email, "owner@x.com");
  assert.equal(doc.chunk_count, 2);
  assert.equal(doc.acl_status, "ok");
  assert.ok(doc.acl_checked_at);
  assert.deepEqual(doc.metadata, { size: 10 });
  assert.equal(doc.source_updated_at.toISOString(), "2026-03-01T09:00:00.000Z");
  assert.deepEqual(
    (await chunks()).map((c) => [c.chunk_index, c.heading, c.page, c.text]),
    [
      [0, "Leave", 1, LEAVE.text],
      [1, "Travel", 2, TRAVEL.text],
    ],
  );
  assert.deepEqual(await grants(), ["user:a@x.com"]);
});

test("an unchanged document embeds nothing but still updates title, link and access", async () => {
  await ingestDocument(ctx, input());
  const before = { rows: await chunks(), doc: await document() };
  const embedder = createFakeEmbedder();
  const result = await ingestDocument(
    { ...ctx, embedder },
    input({ title: "Staff handbook", url: "https://files.example/renamed", access: ok("user:b@x.com") }),
  );
  assert.deepEqual(result, { documentId: before.doc.id, changed: false, embedded: 0, kept: 2, removed: 0 });
  assert.equal(embedder.calls.texts, 0);
  const doc = await document();
  assert.equal(doc.title, "Staff handbook");
  assert.equal(doc.url, "https://files.example/renamed");
  assert.deepEqual(doc.updated_at, before.doc.updated_at, "the content did not change");
  assert.deepEqual(await grants(), ["user:b@x.com"]);
  assert.deepEqual(await chunks(), before.rows);
});

test("an edit embeds only the new passage and keeps the other passages and their conflicts", async () => {
  await ingestDocument(ctx, input());
  const old = idByHeading(await chunks());
  const other = await addDocument(db, { sourceId: source.id, principals: ["anyone"], passages: ["20 days.", "Fly first."] });
  const doc = await document();
  await addConflict(old.Leave, other.chunks[0].id, doc.id, other.id);
  await addConflict(old.Travel, other.chunks[1].id, doc.id, other.id);

  const embedder = createFakeEmbedder();
  const result = await ingestDocument(
    { ...ctx, embedder },
    input({ contentHash: "v2", sections: [PAY, { ...LEAVE, page: 4 }] }),
  );

  assert.deepEqual(result, { documentId: doc.id, changed: true, embedded: 1, kept: 1, removed: 1 });
  assert.equal(embedder.calls.texts, 1);
  const { rows } = await db.query("select * from chunks where document_id = $1 order by chunk_index", [doc.id]);
  assert.deepEqual(rows.map((c) => [c.chunk_index, c.heading, c.page]), [[0, "Pay", 3], [1, "Leave", 4]]);
  assert.equal(rows[1].id, old.Leave);
  assert.equal(await conflictCount(), 1, "only the conflict on the removed passage is gone");
});

test("reordering a document embeds nothing and keeps every passage", async () => {
  await ingestDocument(ctx, input({ sections: [LEAVE, TRAVEL, PAY] }));
  const old = idByHeading(await chunks());
  const result = await ingestDocument(ctx, input({ contentHash: "v2", sections: [PAY, LEAVE, TRAVEL] }));
  assert.deepEqual([result.embedded, result.kept, result.removed], [0, 3, 0]);
  const rows = await chunks();
  assert.deepEqual(rows.map((c) => c.heading), ["Pay", "Leave", "Travel"]);
  assert.deepEqual(idByHeading(rows), old);
});

test("repeated passages are kept one for one", async () => {
  const embedder = createFakeEmbedder();
  const counted = { ...ctx, embedder };
  const first = await ingestDocument(counted, input({ sections: [LEAVE, TRAVEL, LEAVE] }));
  assert.equal(first.embedded, 2, "the repeated text is embedded once");
  const ids = (await chunks()).map((c) => c.id);
  assert.equal(ids.length, 3);

  const same = await ingestDocument(counted, input({ contentHash: "v2", sections: [LEAVE, LEAVE, TRAVEL] }));
  assert.deepEqual([same.embedded, same.kept, same.removed], [0, 3, 0]);
  assert.deepEqual((await chunks()).map((c) => c.id).sort(), [...ids].sort());

  const fewer = await ingestDocument(counted, input({ contentHash: "v3", sections: [LEAVE, TRAVEL] }));
  assert.deepEqual([fewer.embedded, fewer.kept, fewer.removed], [0, 2, 1]);
  assert.equal((await chunks()).length, 2);
});

test("a document whose text was deleted keeps no passages", async () => {
  await ingestDocument(ctx, input());
  const result = await ingestDocument(ctx, input({ contentHash: "v2", sections: [] }));
  assert.deepEqual([result.embedded, result.kept, result.removed], [0, 0, 2]);
  assert.equal((await document()).chunk_count, 0);
});

test("unreadable permissions leave the document to admins only, whatever was passed", async () => {
  const access = { principals: ["anyone", "user:a@x.com"], status: "unreadable", note: "Google refused to list them." };
  await ingestDocument(ctx, input({ access }));
  assert.deepEqual(await grants(), ["admin"]);
  const doc = await document();
  assert.equal(doc.acl_status, "unreadable");
  assert.equal(doc.acl_note, "Google refused to list them.");

  await ingestDocument(ctx, input({ access: ok("user:a@x.com") }));
  assert.deepEqual(await grants(), ["user:a@x.com"]);
  assert.equal((await document()).acl_note, null);
});

test("no principals means nobody, and repeated ones are stored once", async () => {
  await ingestDocument(ctx, input({ access: ok() }));
  assert.deepEqual(await grants(), []);
  await ingestDocument(ctx, input({ access: ok("anyone", "user:a@x.com", "anyone") }));
  assert.deepEqual(await grants(), ["anyone", "user:a@x.com"]);
});

test("a call without access is refused instead of guessed", async () => {
  await assert.rejects(ingestDocument(ctx, input({ access: undefined })), /access/);
  await assert.rejects(ingestDocument(ctx, input({ access: { status: "ok" } })), /access/);
  assert.equal(await document(), undefined);
});

test("a failed write leaves nothing of a new document", async () => {
  const brokenVectors = { ...ctx, embedder: { embedTexts: async (texts) => texts.map(() => [1, 2, 3]) } };
  await assert.rejects(ingestDocument(brokenVectors, input()), /dimensions/);
  await assert.rejects(ingestDocument(ctx, input({ access: ok("everyone") })), /document_acl/);
  assert.equal(await document(), undefined);
  assert.deepEqual(await grants(), []);
  assert.deepEqual(await chunks(), []);
});

test("a failed write leaves the previous version, passages and permissions together", async () => {
  await ingestDocument(ctx, input());
  const before = { doc: await document(), rows: await chunks(), grants: await grants() };
  const brokenVectors = { ...ctx, embedder: { embedTexts: async (texts) => texts.map(() => [1, 2, 3]) } };
  const edit = input({ title: "New", contentHash: "v2", sections: [PAY], access: ok("anyone") });
  await assert.rejects(ingestDocument(brokenVectors, edit), /dimensions/);
  assert.deepEqual({ doc: await document(), rows: await chunks(), grants: await grants() }, before);
});

test("an embedder that returns too few vectors is an error, not a shorter document", async () => {
  const embedder = { embedTexts: async () => [new Array(384).fill(0.1)] };
  await assert.rejects(ingestDocument({ ...ctx, embedder }, input()), /returned 1 vectors for 2 texts/);
  assert.equal(await document(), undefined);
});

test("no transaction is open while the model runs", async () => {
  let isOpen = false;
  const watched = {
    ...db,
    tx: async (work) => {
      isOpen = true;
      return db.tx(work).finally(() => (isOpen = false));
    },
  };
  const { embedTexts } = createFakeEmbedder();
  let ran = 0;
  const embedder = {
    embedTexts: async (texts) => {
      ran += 1;
      assert.equal(isOpen, false);
      return embedTexts(texts);
    },
  };
  await ingestDocument({ ...ctx, db: watched, embedder }, input());
  assert.equal(ran, 1);
});

test("many versions arriving at once leave the passages of exactly one of them", async () => {
  const versions = { v1: [LEAVE, TRAVEL], v2: [TRAVEL, PAY], v3: [PAY], v4: [LEAVE, PAY, TRAVEL] };
  const names = Object.keys(versions);
  for (let round = 0; round < 8; round++) {
    const order = Array.from({ length: 10 }, (_, i) => names[(i * (round + 1) + round) % names.length]);
    await Promise.all(
      order.map((name) => ingestDocument(ctx, input({ contentHash: name, sections: versions[name] }))),
    );
    assert.equal((await db.query("select 1 from documents")).rows.length, 1);
    const doc = await document();
    const expected = versions[doc.content_hash].map((s) => s.heading);
    assert.deepEqual((await chunks()).map((c) => c.heading), expected, `round ${round}`);
    assert.equal(doc.chunk_count, expected.length);
  }
});

test("quotes, braces and backslashes in the text survive storage", async () => {
  const text = `He said "it's {5,6}" \\ then NULL, 'x'); drop table chunks; --`;
  await ingestDocument(ctx, input({ sections: [section('A "quoted" {heading}', text), section(null, "NULL")] }));
  assert.deepEqual((await chunks()).map((c) => [c.heading, c.text]), [['A "quoted" {heading}', text], [null, "NULL"]]);
});

test("a passage that disappears while the model runs is embedded again", async () => {
  await ingestDocument(ctx, input());
  const { embedTexts } = createFakeEmbedder();
  let hasInterfered = false;
  const embedder = {
    embedTexts: async (texts) => {
      if (!hasInterfered) {
        hasInterfered = true;
        await ingestDocument(ctx, input({ contentHash: "v2", sections: [TRAVEL] }));
      }
      return embedTexts(texts);
    },
  };
  await ingestDocument({ ...ctx, embedder }, input({ contentHash: "v3", sections: [LEAVE, PAY] }));
  assert.deepEqual((await chunks()).map((c) => c.heading), ["Leave", "Pay"]);
});

test("access can be replaced without touching the content", async () => {
  const { documentId } = await ingestDocument(ctx, input());
  const rows = await chunks();
  await setDocumentAccess(ctx, { documentId, access: ok("group:hr@x.com", "group:hr@x.com") });
  assert.deepEqual(await grants(), ["group:hr@x.com"]);
  await setDocumentAccess(ctx, { documentId, access: { principals: ["anyone"], status: "unreadable", note: "Unknown group." } });
  assert.deepEqual(await grants(), ["admin"]);
  assert.equal((await document()).acl_note, "Unknown group.");
  assert.deepEqual(await chunks(), rows);
});

test("a failed access change keeps the old grants, and an unknown document is a 404", async () => {
  const { documentId } = await ingestDocument(ctx, input());
  await assert.rejects(setDocumentAccess(ctx, { documentId, access: ok("nonsense") }));
  assert.deepEqual(await grants(), ["user:a@x.com"]);
  await assert.rejects(
    setDocumentAccess(ctx, { documentId: source.id, access: ok("anyone") }),
    (err) => err.status === 404,
  );
});

test("removing a document takes its passages, grants and conflicts with it", async () => {
  const { documentId } = await ingestDocument(ctx, input());
  const other = await addDocument(db, { sourceId: source.id, principals: ["anyone"], passages: ["20 days."] });
  await addConflict((await chunks())[0].id, other.chunks[0].id, documentId, other.id);

  assert.deepEqual(await removeDocument(ctx, { sourceId: source.id, externalId: "file-1" }), { removed: true });
  assert.deepEqual((await db.query("select id from documents")).rows, [{ id: other.id }]);
  assert.deepEqual(await grants(), ["anyone"]);
  assert.equal(await conflictCount(), 0);
  assert.deepEqual(await removeDocument(ctx, { sourceId: source.id, externalId: "file-1" }), { removed: false });
});
