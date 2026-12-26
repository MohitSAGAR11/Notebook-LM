import assert from "node:assert/strict";
import { test } from "node:test";
import { containsQuote } from "../../eval/lib/metrics.js";
import { loadCorpus, loadQuestions } from "../../eval/loadCorpus.js";
import { chunkSections } from "../../src/ingest/chunker.js";
import { blindTo, canSee } from "./access.js";

const { documents, personas, conflicts } = loadCorpus();
const questions = loadQuestions();
const byId = new Map(documents.map((doc) => [doc.id, doc]));
const passages = new Map(documents.map((doc) => [doc.id, chunkSections(doc.sections).map((chunk) => chunk.text)]));
const ofType = (type) => questions.filter((q) => q.type === type);
const docsOf = (question) => question.expect.map(({ doc }) => byId.get(doc));
const persona = (key) => personas.find((p) => p.key === key);

/**
 * Words that would mean a document does answer an "unanswerable" question.
 * A later edit to the corpus that adds one of these makes the label wrong.
 */
const MUST_BE_ABSENT = {
  u01: /child ?care|nurser|day ?care|cr[eè]che|babysit/i,
  u02: /mileage|per mile|(own|personal|private) (car|vehicle)/i,
  u03: /\b(dogs?|pets?|puppy|animals)\b(?! materials)/i,
  u04: /(we|brightpine|company) (match|adds?|contribut)|employer contribution|matching/i,
  u05: /wom[ae]n'?s|ladies|female/i,
  u06: /overseas|export|import dut|customs|abroad (shops|orders)|international (order|shipping|retailer)/i,
  u07: /camera|cctv|footage|surveillance/i,
  u08: /\bparty\b|barbecue|summer (event|social|do)\b/i,
  u09: /referral|recommend(ed|ing)? (a|someone|friend)|bonus/i,
  u10: /\b(sold|sales of) [\d,]+|[\d,]+ (tents|units|corries?) (were )?sold|sell-through/i,
};

test("there are 60 questions in the agreed mix", () => {
  const count = (type) => ofType(type).length;
  assert.deepEqual(
    { single: count("single"), multi: count("multi"), unanswerable: count("unanswerable"), restricted: count("restricted"), conflicting: count("conflicting") },
    { single: 22, multi: 10, unanswerable: 10, restricted: 10, conflicting: 8 },
  );
  assert.equal(questions.length, 60);
  assert.equal(new Set(questions.map((q) => q.id)).size, 60);
  assert.equal(new Set(questions.map((q) => q.question.toLowerCase())).size, 60);
});

test("every label is an exact quote from a document, and survives chunking", () => {
  for (const { id, expect } of questions) {
    for (const { doc, quote } of expect) {
      const document = byId.get(doc);
      assert.ok(document, `${id}: unknown document ${doc}`);
      assert.ok(document.text.includes(quote), `${id}: "${quote}" is not in ${document.file}`);
      assert.ok(quote.length >= 40 && quote.length <= 200, `${id}: ${quote.length} characters`);
      assert.ok(passages.get(doc).some((text) => containsQuote(text, quote)), `${id}: no passage holds "${quote}"`);
      const elsewhere = documents.filter((other) => other.id !== doc && other.text.includes(quote));
      assert.deepEqual(elsewhere.map((d) => d.id), [], `${id}: the quote is also in another document`);
    }
  }
});

test("each type has the right number of source documents", () => {
  const sources = (question) => new Set(question.expect.map(({ doc }) => doc)).size;
  for (const q of ofType("single")) assert.equal(sources(q), 1, q.id);
  for (const q of ofType("multi")) assert.ok(sources(q) >= 2, q.id);
  for (const q of ofType("unanswerable")) assert.equal(sources(q), 0, q.id);
  for (const q of ofType("restricted")) assert.equal(sources(q), 1, q.id);
  for (const q of ofType("conflicting")) assert.equal(sources(q), 2, q.id);
  for (const q of questions) assert.ok(q.question.length > 10 && q.answer, q.id);
});

test("whoever a question is asked as can see every document it needs", () => {
  for (const question of questions) {
    assert.ok(persona(question.askAs), `${question.id}: unknown persona ${question.askAs}`);
    for (const doc of docsOf(question)) assert.ok(canSee(persona(question.askAs), doc), `${question.id}: ${question.askAs} can't see ${doc.id}`);
  }
});

test("forbiddenFor lists exactly the personas who can see none of the answer", () => {
  for (const question of questions) {
    const expected = question.expect.length > 0 ? blindTo(personas, docsOf(question)) : [];
    assert.deepEqual([...question.forbiddenFor].sort(), expected.sort(), question.id);
  }
});

test("restricted questions are off limits to someone, and every persona is refused at least one", () => {
  for (const question of ofType("restricted")) {
    assert.ok(question.forbiddenFor.length > 0, question.id);
    for (const key of question.forbiddenFor) {
      for (const doc of docsOf(question)) assert.ok(!canSee(persona(key), doc), `${question.id}: ${key} can see ${doc.id}`);
    }
  }
  const refused = new Set(ofType("restricted").flatMap((q) => q.forbiddenFor));
  assert.deepEqual([...refused].sort(), personas.map((p) => p.key).sort());
});

test("conflicting questions ask about a planted conflict, and quote both sides", () => {
  const key = (sides) => sides.map(({ doc, quote }) => `${doc}|${quote}`).sort().join("\n");
  const planted = new Set(conflicts.map(({ a, b }) => key([a, b])));
  for (const question of ofType("conflicting")) assert.ok(planted.has(key(question.expect)), question.id);
});

test("no other question has a contested answer", () => {
  const contested = new Set(conflicts.flatMap(({ a, b }) => [a.quote, b.quote]));
  for (const question of questions.filter((q) => q.type !== "conflicting")) {
    for (const { quote } of question.expect) assert.ok(!contested.has(quote), `${question.id}: "${quote}" is contradicted elsewhere`);
  }
});

test("nothing in the corpus answers an unanswerable question", () => {
  assert.deepEqual(ofType("unanswerable").map((q) => q.id).sort(), Object.keys(MUST_BE_ABSENT).sort());
  for (const [id, pattern] of Object.entries(MUST_BE_ABSENT)) {
    for (const doc of documents) assert.doesNotMatch(doc.text, pattern, `${id} may be answered by ${doc.id}`);
  }
});
