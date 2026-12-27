import assert from "node:assert/strict";
import { test } from "node:test";
import { CHUNK_LIMITS, chunkSections } from "../../src/ingest/chunker.js";

const squash = (text) => text.replace(/\s+/g, "");

/** Distinct sentences and paragraphs of varied length, the way real documents look. */
const sentence = (n) => {
  const extra = ["", " after the manager signs", " unless the finance team asks for a receipt"][n % 3];
  return `Rule ${n} says that item ${n * 7} must be reviewed${extra} within ${(n % 9) + 2} days.`;
};
const paragraph = (n) => Array.from({ length: (n % 4) + 2 }, (_, i) => sentence(n * 10 + i)).join(" ");
const paragraphs = (count) => Array.from({ length: count }, (_, n) => paragraph(n));
const section = (text, heading = null, page = null) => ({ heading, page, text });

/** Longest suffix of `a` that is also a prefix of `b`. */
function sharedEdge(a, b) {
  for (let size = Math.min(a.length, b.length); size > 0; size--) {
    if (a.endsWith(b.slice(0, size))) return size;
  }
  return 0;
}

test("neighbouring chunks of a long section truly overlap, by whole sentences", () => {
  const chunks = chunkSections([section(paragraphs(60).join("\n\n"))]);
  assert.ok(chunks.length > 10);
  for (let i = 1; i < chunks.length; i++) {
    const shared = sharedEdge(chunks[i - 1].text, chunks[i].text);
    assert.ok(shared >= 40, `pair ${i} shares only ${shared} characters`);
    assert.ok(shared <= CHUNK_LIMITS.overlap, `pair ${i} shares ${shared} characters`);
    assert.match(chunks[i].text, /^Rule \d+ says/, "the overlap starts at a sentence");
  }
});

test("a last sentence too long to repeat whole is repeated from a word, and marked as cut", () => {
  const long = (n) => `${`Clause ${n} covers suppliers and their agents `.repeat(8).trim()}.`;
  const chunks = chunkSections([section(Array.from({ length: 12 }, (_, n) => long(n)).join(" "))]);
  assert.ok(chunks.length > 2);
  for (let i = 1; i < chunks.length; i++) {
    assert.match(chunks[i].text, /^…\S/);
    const shared = sharedEdge(chunks[i - 1].text, chunks[i].text.slice(1));
    assert.ok(shared > 100 && shared <= CHUNK_LIMITS.overlap, `pair ${i} shares ${shared}`);
  }
});

test("chunks stay under the hard maximum and near the target", () => {
  const chunks = chunkSections([section(paragraphs(80).join("\n\n"))]);
  const sizes = chunks.map((c) => c.text.length);
  assert.ok(Math.max(...sizes) <= CHUNK_LIMITS.max);
  const mean = sizes.reduce((a, b) => a + b, 0) / sizes.length;
  assert.ok(mean > 650 && mean < 900, `mean size ${mean}`);
});

test("no sentence is lost, and order is kept", () => {
  const source = paragraphs(40);
  const chunks = chunkSections([section(source.join("\n\n"))]);
  const starts = source
    .join(" ")
    .match(/Rule \d+ says[^.]+\./g)
    .map((s) => chunks.findIndex((c) => c.text.includes(s)));
  assert.ok(!starts.includes(-1));
  assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
});

test("changing one paragraph of a long document leaves most chunks unchanged", () => {
  const before = paragraphs(120);
  const edits = {
    replaced: before.with(55, "The travel allowance is now 90 dollars a day, paid at the end of the month."),
    inserted: before.toSpliced(55, 0, paragraph(501), paragraph(502)),
    deleted: before.toSpliced(55, 1),
  };
  const original = chunkSections([section(before.join("\n\n"))]);
  const known = new Set(original.map((c) => c.hash));
  for (const [kind, after] of Object.entries(edits)) {
    const chunks = chunkSections([section(after.join("\n\n"))]);
    const changed = chunks.filter((c) => !known.has(c.hash)).length;
    assert.ok(changed >= 1, kind);
    assert.ok(changed <= 8, `${kind}: ${changed} of ${chunks.length} chunks changed`);
  }
});

test("an edit in one section never touches another section's chunks", () => {
  const make = (middle) => [
    section(paragraphs(12).join("\n\n"), "Leave"),
    section(middle, "Travel"),
    section(paragraphs(12).join("\n\n"), "Security"),
  ];
  const hashes = (sections, heading) =>
    chunkSections(sections).filter((c) => c.heading === heading).map((c) => c.hash);
  const [a, b] = [make("Fly economy."), make("Fly business on trips over eight hours.")];
  assert.deepEqual(hashes(a, "Leave"), hashes(b, "Leave"));
  assert.deepEqual(hashes(a, "Security"), hashes(b, "Security"));
  assert.notDeepEqual(hashes(a, "Travel"), hashes(b, "Travel"));
});

test("nothing is repeated across a heading, and small sections keep their own chunk", () => {
  const chunks = chunkSections([
    section("Interns get 12 days.", "Leave"),
    section("Receipts are needed above 25 dollars.", "Expenses"),
  ]);
  assert.deepEqual(
    chunks.map(({ heading, text }) => ({ heading, text })),
    [
      { heading: "Leave", text: "Interns get 12 days." },
      { heading: "Expenses", text: "Receipts are needed above 25 dollars." },
    ],
  );
});

test("empty sections produce nothing", () => {
  assert.deepEqual(chunkSections([]), []);
  assert.deepEqual(chunkSections([section(" \n\n\t "), section("", "Title only")]), []);
});

test("a very long unbroken string is split without losing or repeating a character", () => {
  const blob = Array.from({ length: 4000 }, (_, i) => (i % 36).toString(36)).join("");
  const chunks = chunkSections([section(blob)]);
  assert.ok(chunks.every((c) => c.text.length <= CHUNK_LIMITS.max));
  assert.equal(chunks.map((c) => c.text).join(""), blob);
});

test("splitting never cuts a surrogate pair in half", () => {
  const chunks = chunkSections([section(`a${"😀".repeat(1500)}`)]);
  assert.ok(chunks.every((c) => c.text.isWellFormed()));
  assert.equal(squash(chunks.map((c) => c.text).join("")).length, 3001);
});

test("a long table is split between rows", () => {
  const rows = Array.from({ length: 60 }, (_, i) => `| Grade ${i} | Band ${i * 3} | ${1000 + i} dollars |`);
  const chunks = chunkSections([section(rows.join("\n"), "Pay bands")]);
  assert.ok(chunks.length > 1);
  for (const { text } of chunks) assert.ok(text.split("\n").every((line) => rows.includes(line)));
});

test("line wraps inside a PDF paragraph are not sentence ends", () => {
  const wrapped = paragraphs(20).join(" ").replace(/(.{1,60}) /g, "$1\n");
  const chunks = chunkSections([section(wrapped, null, 3)]);
  for (const chunk of chunks.slice(1)) assert.match(chunk.text, /^Rule\s\d+\ssays/);
});

test("page numbers are kept, and moving a page does not change the hash", () => {
  const [onTwo] = chunkSections([section("The office closes at six.", null, 2)]);
  const [onThree] = chunkSections([section("The office closes at six.", null, 3)]);
  assert.equal(onTwo.page, 2);
  assert.equal(onThree.page, 3);
  assert.equal(onTwo.hash, onThree.hash);
});

test("the hash covers the heading and the text", () => {
  const hash = (heading, text) => chunkSections([section(text, heading)])[0].hash;
  assert.match(hash("A", "Same."), /^[0-9a-f]{64}$/);
  assert.equal(hash("A", "Same."), hash("A", "Same."));
  assert.notEqual(hash("A", "Same."), hash("B", "Same."));
  assert.notEqual(hash("A", "Same."), hash("A", "Other."));
  assert.notEqual(hash("A b", "c"), hash("A", "b c"));
});

test("characters Postgres can't store are removed, and the input is not changed", () => {
  const input = Object.freeze([Object.freeze(section("One\u0000 two\r\nthree", "He\u0000ading"))]);
  const [chunk] = chunkSections(input);
  assert.equal(chunk.text, "One two\nthree");
  assert.equal(chunk.heading, "Heading");
});

test("whatever the text looks like, every chunk is a slice of it and no gap holds a word", () => {
  let seed = 7;
  const random = (max) => (seed = (seed * 48271) % 2147483647) % max;
  const pieces = [
    // Distinct words, so a chunk can only match the place it came from.
    () => `w${random(1e6)}`,
    () => `n${random(1e6)}.`,
    () => Array.from({ length: random(200) }, () => random(1e6).toString(36)).join(""),
    () => ["\n", "\n\n", "\n- ", "\n| ", "\n \n", "   "][random(6)],
    () => ["é!", "why?", "日本語。", "Dr."][random(4)],
  ];
  for (let round = 0; round < 40; round++) {
    const text = Array.from({ length: random(600) }, () => pieces[random(20) < 14 ? 0 : random(5)]())
      .join(" ")
      .replace(/\n{3,}/g, "\n\n");
    let covered = 0;
    let from = 0;
    for (const chunk of chunkSections([section(text)])) {
      assert.ok(chunk.text.length <= CHUNK_LIMITS.max);
      const slice = chunk.text.replace(/^…/, "");
      const start = text.indexOf(slice, from);
      assert.ok(start >= 0, "a chunk is not a slice of the section");
      assert.equal(text.slice(covered, Math.max(covered, start)).trim(), "", "text between two chunks was lost");
      [from, covered] = [start, start + slice.length];
    }
    assert.equal(text.slice(covered).trim(), "", "text after the last chunk was lost");
  }
});
