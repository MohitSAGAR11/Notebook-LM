import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { BYTES_PER_PASSAGE } from "../../src/documents/databaseRoom.js";
import { chunkSections, toChunk } from "../../src/ingest/chunker.js";
import { ingestDocument } from "../../src/ingest/ingestDocument.js";
import { PASSAGE_LIMITS, roomFor } from "../../src/shared/passages.js";
import { VECTOR_LENGTH } from "../../src/shared/searchModel.js";
import { createTestDb } from "../helpers/db.js";
import { testCtx } from "../helpers/fakes.js";
import { addSource } from "../helpers/seed.js";

const PASSAGES = 300;

let db;
before(async () => (db = await createTestDb()));
after(() => db.close());

/** Numbers that look random, but are the same in every run, so nothing can be made smaller by repeating. */
function createRandom(seed = 1) {
  let state = seed;
  return (below) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
}
const random = createRandom();
const letter = () => "bcdfghjklmnpqrstvwxz"[random(20)];
const pair = () => letter() + random(10);
const chinese = () => String.fromCharCode(0x4e00 + random(20_000));

const WORDS = {
  "short words": pair,
  "words in pairs, which are searchable in three ways": () => `${pair()}-${pair()}`,
  "addresses, which are searchable in parts too": () => `${pair()}.co/${pair()}`,
  "Chinese letters with spaces between them": () => chinese() + chinese(),
};

function textOf(word, length) {
  let text = "";
  while (text.length < length) text += `${word()} `;
  return text.slice(0, length).trim();
}

const vector = () => {
  const values = Float32Array.from({ length: VECTOR_LENGTH }, () => random(1000) - 500);
  const length = Math.hypot(...values);
  return values.map((value) => value / length);
};

for (const [name, word] of Object.entries(WORDS)) {
  for (const headingLength of [200, 1_300]) {
    test(`no upload takes more of the database than it is counted for: ${name}, headings of ${headingLength}`, async () => {
      const chunks = Array.from({ length: PASSAGES }, () =>
        toChunk({ heading: textOf(word, headingLength), page: 1, text: textOf(word, PASSAGE_LIMITS.max) }),
      );
      const size = async () => (await db.query("select pg_database_size(current_database())::float8 as bytes")).rows[0].bytes;
      const source = await addSource(db, { connector: "upload" });
      const before = await size();
      await ingestDocument(
        testCtx({ db }),
        {
          sourceId: source.id,
          externalId: name,
          kind: "file",
          title: name,
          contentHash: name,
          access: { principals: ["user:a@x.com"], status: "ok" },
        },
        { chunks, vectors: new Map(chunks.map((chunk) => [chunk.hash, vector()])) },
      );
      const taken = ((await size()) - before) / roomFor(chunks);
      assert.ok(taken <= BYTES_PER_PASSAGE, `${Math.round(taken)} bytes for each ordinary passage`);
    });
  }
}

test("a stored document says how much room it takes, also after it has changed", async () => {
  const source = await addSource(db);
  const store = async (text, contentHash) => {
    const chunks = chunkSections([{ heading: null, page: null, text }]);
    const input = { sourceId: source.id, externalId: "a", kind: "file", title: "a", contentHash, access: { principals: [], status: "ok" } };
    const { documentId } = await ingestDocument(testCtx({ db }), input, { chunks });
    const { rows } = await db.query("select room, chunk_count from documents where id = $1", [documentId]);
    return [rows[0].chunk_count, rows[0].room];
  };
  assert.deepEqual(await store("Short.", "v1"), [1, 1]);
  assert.deepEqual(await store("क".repeat(800), "v2"), [1, 2]);
  assert.deepEqual(await store("Short again.", "v3"), [1, 1]);
});
