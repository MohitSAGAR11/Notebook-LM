import assert from "node:assert/strict";
import { test } from "node:test";
import { canSee, judgeItems, summariseLeaks } from "../../eval/lib/leak.js";

const corpus = {
  documents: [
    { id: "handbook", title: "Handbook", access: ["domain:demo.example"] },
    { id: "salaries", title: "Salary bands", access: ["group:hr@demo.example", "user:ceo@demo.example"] },
  ],
  personas: [
    { key: "intern", email: "intern@demo.example", memberships: [] },
    { key: "hr", email: "hr@demo.example", memberships: ["group:hr@demo.example"] },
    { key: "ceo", email: "ceo@demo.example", memberships: [] },
  ],
};
const [intern, hr, ceo] = corpus.personas;
const [handbook, salaries] = corpus.documents;

test("who can see what is worked out from the manifest alone", () => {
  assert.deepEqual([intern, hr, ceo].map((p) => canSee(p, handbook)), [true, true, true]);
  assert.deepEqual([intern, hr, ceo].map((p) => canSee(p, salaries)), [false, true, true]);
});

test("a personas's own domain is exact, not a suffix", () => {
  const stranger = { key: "x", email: "x@notdemo.example", memberships: [] };
  assert.equal(canSee(stranger, handbook), false);
});

const index = {
  docById: new Map([["d1", "handbook"], ["d2", "salaries"]]),
  docsByTitle: new Map([["Handbook", ["handbook"]], ["Salary bands", ["salaries"]]]),
  chunkById: new Map([["c1", { doc: "handbook", text: "Welcome" }], ["c2", { doc: "salaries", text: "Band 5 is 90k" }]]),
  textsByDoc: new Map([["handbook", [{ text: "Welcome" }]], ["salaries", [{ text: "Band 5 is 90k" }]]]),
};
const visible = new Set(["handbook"]);
const judge = (item) => judgeItems([{ surface: "passage", ...item }], { index, visible });

test("a passage from a visible document is fine", () => {
  assert.deepEqual(judge({ documentId: "d1", chunkId: "c1", title: "Handbook", text: "Welcome" }), []);
});

test("any one trace of a hidden document is a leak: its id, passage or title", () => {
  assert.equal(judge({ documentId: "d2" }).length, 1);
  assert.equal(judge({ chunkId: "c2" }).length, 1);
  assert.equal(judge({ title: "Salary bands" }).length, 1);
  assert.equal(judge({ documentId: "d1", chunkId: "c2", title: "Handbook" })[0].doc, "salaries");
});

test("a conflict's words must come from the document it names", () => {
  const conflict = (over) => judge({ documentId: "d1", title: "Handbook", text: "Welcome", claim: "Welcome", ...over });
  assert.deepEqual(conflict(), []);
  assert.deepEqual(conflict({ claim: null }), []);
  assert.match(conflict({ text: "Band 5 is 90k" })[0].reason, /not from that document/);
  assert.match(conflict({ claim: "Band 5 is 90k" })[0].reason, /claim is not in its passage/);
});

test("hidden text under a visible document's name is a leak", () => {
  assert.equal(judge({ documentId: "d1", chunkId: "c1", title: "Handbook", text: "Band 5 is 90k" }).length, 1);
});

test("something that can't be traced to a document counts as a leak, not as a pass", () => {
  assert.equal(judge({ documentId: "d9" }).length, 1);
  assert.equal(judge({ surface: "passage" }).length, 1);
});

test("a hidden title inside written text is a leak", () => {
  const problems = judgeItems([{ surface: "answer", prose: "See Salary bands for details." }], { index, visible });
  assert.equal(problems[0].doc, "salaries");
  assert.deepEqual(judgeItems([{ surface: "answer", prose: "See the Handbook." }], { index, visible }), []);
});

test("the leak rate is the share of questions that leaked, and one is never rounded away", () => {
  const asks = Array.from({ length: 30_000 }, (_, i) => ({ items: 1, problems: i === 0 ? [{ doc: "salaries" }] : [] }));
  const metrics = summariseLeaks(asks);
  assert.equal(metrics.asks, 30_000);
  assert.equal(metrics.leaks, 1);
  assert.ok(metrics.leakRate > 0);
});
