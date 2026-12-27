import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { judgeFaithfulness, pickQuestions, runAnswers } from "../../eval/lib/answers.js";
import { createCachedLlm } from "../../eval/lib/llmCache.js";
import { createFakeLlm } from "../helpers/fakes.js";

let root;
before(async () => (root = await mkdtemp(join(tmpdir(), "llm-cache-"))));
after(() => rm(root, { recursive: true, force: true }));
const freshDir = async () => pathToFileURL(`${await mkdtemp(join(root, "c-"))}/`);
const cached = (llm, dir, models = ["m1"]) => createCachedLlm(llm, { dir, models, sleep: async () => {} });
const request = { messages: [{ role: "user", content: "hello" }], maxTokens: 10, temperature: 0, purpose: "x" };

test("a reply is paid for once, also in a later run", async () => {
  const dir = await freshDir();
  const llm = createFakeLlm(["first", "second"]);
  assert.equal((await cached(llm, dir).complete(request)).text, "first");
  assert.equal((await cached(llm, dir).complete(request)).text, "first");
  assert.equal(llm.requests.length, 1);
});

test("another prompt or another model is another request", async () => {
  const dir = await freshDir();
  const llm = createFakeLlm(["a", "b", "c"]);
  await cached(llm, dir).complete(request);
  await cached(llm, dir).complete({ ...request, temperature: 1 });
  assert.equal((await cached(llm, dir, ["m2"]).complete(request)).text, "c");
});

test("a failure is remembered as a failure and never cached", async () => {
  const dir = await freshDir();
  const llm = cached(createFakeLlm([new Error("quota"), "later"]), dir);
  await assert.rejects(llm.complete(request), /quota/);
  assert.match(llm.failure().message, /quota/);
  assert.equal((await readdir(dir)).length, 0);
  assert.equal((await llm.complete(request)).text, "later");
});

const passages = [{ title: "Leave", text: "Staff may carry over five days." }];

test("faithfulness is the share of claims the cited passages support", async () => {
  const llm = createFakeLlm([
    JSON.stringify({ claims: ["Five days carry over.", "The year ends in June."] }),
    JSON.stringify({ verdicts: [{ claim: 1, supported: true }, { claim: 2, supported: false }] }),
  ]);
  const result = await judgeFaithfulness(llm, { question: "q", answer: "a", passages });
  assert.deepEqual([result.claims, result.supported, result.faithfulness], [2, 1, 0.5]);
});

test("a claim the judge skipped is not counted as supported", async () => {
  const llm = createFakeLlm([
    JSON.stringify({ claims: ["One.", "Two."] }),
    JSON.stringify({ verdicts: [{ claim: 1, supported: true }, { claim: 1, supported: true }] }),
  ]);
  await assert.rejects(judgeFaithfulness(llm, { question: "q", answer: "a", passages }), /every claim/);
});

const questions = [
  { id: "s1", type: "single", question: "s1", askAs: "p", expect: [{}] },
  { id: "s2", type: "single", question: "s2", askAs: "p", expect: [{}] },
  { id: "s3", type: "single", question: "s3", askAs: "p", expect: [{}] },
  { id: "u1", type: "unanswerable", question: "u1", askAs: "p", expect: [] },
  { id: "u2", type: "unanswerable", question: "u2", askAs: "p", expect: [] },
];

test("a limited run takes turns between question types, the same way every time", () => {
  assert.deepEqual(pickQuestions(questions, 4).map((q) => q.id), ["s1", "u1", "s2", "u2"]);
  assert.deepEqual(pickQuestions(questions, 99).length, 5);
});

const claimsReply = JSON.stringify({ claims: ["One."] });
const supportedReply = JSON.stringify({ verdicts: [{ claim: 1, supported: true }] });
const answered = { status: "answered", answer: "One [1].", citations: passages };
const refused = { status: "refused", answer: "No.", citations: [] };
const judge = () => createFakeLlm([(r) => (r.purpose === "eval-claims" ? claimsReply : supportedReply)]);
const withFailure = (llm, failure = null) => ({ ...llm, failure: () => failure });

test("refusals are scored for both kinds of question", async () => {
  const replies = { s1: answered, s2: refused, s3: answered, u1: refused, u2: answered };
  const run = await runAnswers({ questions, llm: withFailure(judge()), ask: async (q) => replies[q.id] });
  assert.equal(run.isComplete, true);
  assert.equal(run.metrics.faithfulness, 1);
  assert.equal(run.metrics.correctRefusals, 0.5);
  assert.equal(run.metrics.wrongRefusals, 0.3333);
  assert.equal(run.metrics.answersJudged, 3);
});

test("when the quota runs out the run stops without a number", async () => {
  const llm = withFailure(judge(), new Error("daily limit"));
  let asked = 0;
  const run = await runAnswers({ questions, llm, ask: async () => ((asked += 1), { status: "passages", citations: [] }) });
  assert.deepEqual([run.isComplete, run.done, run.metrics], [false, 0, null]);
  assert.equal(asked, 1);
});

test("an unreadable verdict is counted as not judged, and the run goes on", async (t) => {
  t.mock.method(console, "warn", () => {});
  const llm = withFailure(createFakeLlm(["no JSON here"]));
  const run = await runAnswers({ questions: questions.slice(0, 1), llm, ask: async () => answered });
  assert.equal(run.isComplete, true);
  assert.deepEqual([run.metrics.faithfulness, run.metrics.answersJudged, run.metrics.answersNotJudged], [null, 0, 1]);
});
