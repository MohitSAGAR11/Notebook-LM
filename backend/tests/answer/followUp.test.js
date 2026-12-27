import assert from "node:assert/strict";
import { test } from "node:test";
import { dependsOnHistory, rewriteQuestion } from "../../src/answer/followUp.js";
import { createFakeLlm } from "../helpers/fakes.js";

const HISTORY = [
  { role: "user", content: "How many days of annual leave do employees get?" },
  { role: "assistant", content: "Employees get 25 days [1][3]." },
];

test("nothing depends on an empty history", () => {
  assert.equal(dependsOnHistory("What about it?", []), false);
});

for (const question of [
  "What about contractors?",
  "And in the Berlin office?",
  "Why?",
  "For contractors too?",
  "How long do employees have to claim it?",
  "Does that apply to interns as well?",
  "Who approves those requests in finance?",
  "Can you explain what you said about carry-over?",
  "Is the same limit used for hotel bookings abroad? What is the previous one?",
  "Who else needs to sign the form?",
  "IS IT THE SAME FOR CONTRACTORS IN SPAIN?",
]) {
  test(`needs the conversation: ${question}`, () => assert.equal(dependsOnHistory(question, HISTORY), true));
}

for (const question of [
  "How much can I spend on a hotel in London?",
  "Who approves travel requests over 500 pounds?",
  "What is the policy that covers remote work abroad?",
  "Does the handbook say that contractors get sick pay?",
  "What does IT need before my first day?",
  "What is the travel budget for this year?",
  "What support exists for those who work night shifts?",
  "What if I lose my company laptop?",
]) {
  test(`stands alone: ${question}`, () => assert.equal(dependsOnHistory(question, HISTORY), false));
}

test("the rewrite request holds the conversation as text, never as chat roles", async () => {
  const llm = createFakeLlm(["How many days of annual leave do contractors get?"]);
  const rewritten = await rewriteQuestion({ llm }, { question: "What about contractors?", history: HISTORY });
  assert.equal(rewritten, "How many days of annual leave do contractors get?");
  const [{ messages, purpose }] = llm.requests;
  assert.equal(purpose, "rewrite");
  assert.deepEqual(messages.map((m) => m.role), ["system", "user"]);
  assert.match(messages[1].content, /Assistant: Employees get 25 days\.\n/); // old citation numbers are gone
});

test("tidies the reply and rejects one that isn't a question-sized line", async () => {
  const rewrite = (reply) => rewriteQuestion({ llm: createFakeLlm([reply]) }, { question: "Why?", history: HISTORY });
  assert.equal(await rewrite('Rewritten question: "Why do employees get 25 days?"\nBecause...'), "Why do employees get 25 days?");
  assert.equal(await rewrite('""'), null);
  assert.equal(await rewrite("x".repeat(501)), null);
});
