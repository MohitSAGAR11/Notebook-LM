import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { evaluationReader } from "../../eval/lib/commands.js";
import { createScratch } from "../../eval/lib/scratch.js";
import { answerQuestion } from "../../src/answer/answerQuestion.js";
import { principalsForEmail } from "../../src/auth/principals.js";
import { toPublicUser } from "../../src/auth/users.js";
import { createFakeEmbedder, createFakeReranker } from "../helpers/fakes.js";
import { corpus } from "./fixture.js";

const QUESTION = "What do senior engineers in band five earn?";
const requests = [];
const llm = {
  isConfigured: () => true,
  complete: async (request) => requests.push(request) && { text: "This is what I was given. [1]", provider: "stand-in", model: "stand-in" },
};

let ctx;
let close;
before(async () => {
  ({ ctx, close } = await createScratch(corpus, { llm, embedder: createFakeEmbedder(), reranker: createFakeReranker() }));
});
after(() => close());

const asVisitor = async ({ email }) => {
  const { rows } = await ctx.db.query("select * from users where email = $1", [email]);
  return { user: toPublicUser(ctx.config, rows[0]), principals: await principalsForEmail(ctx, email) };
};
/** The answer, and what the model was sent for it. */
async function ask(reader) {
  requests.length = 0;
  const { trace, citations, status } = await answerQuestion(ctx, { ...reader, question: QUESTION, history: [] });
  return { found: trace.candidates, citations, status, sent: requests.map(({ messages }) => messages), requests: [...requests] };
}

for (const persona of corpus.personas) {
  test(`the evaluation searches as ${persona.key}: the same access and the same passages as the demo visitor`, async () => {
    const [evaluation, visitor] = [await evaluationReader(ctx, persona), await asVisitor(persona)];
    assert.deepEqual(evaluation.principals, visitor.principals);
    assert.ok(!evaluation.principals.includes("admin"), "the admin flag must not become admin access");
    const [measured, shown] = [await ask(evaluation), await ask(visitor)];
    for (const part of ["found", "citations", "status", "sent"]) assert.deepEqual(measured[part], shown[part], part);
  });
}

test("the evaluation's documents are invented, so every configured model may be asked", async () => {
  const { requests: sent } = await ask(await evaluationReader(ctx, corpus.personas[0]));
  assert.deepEqual([...new Set(sent.map((request) => request.isPrivate))], [false]);
});

test("the evaluation doesn't count as a visitor, so it gets the full daily limit", async () => {
  const [persona] = corpus.personas;
  const countsAsVisitor = ({ requests: sent }) => sent.some((request) => request.isVisitor);
  assert.equal(countsAsVisitor(await ask(await asVisitor(persona))), true);
  assert.equal(countsAsVisitor(await ask(await evaluationReader(ctx, persona))), false);
});
