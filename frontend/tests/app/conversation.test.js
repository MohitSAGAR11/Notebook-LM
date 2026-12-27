import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import assert from "node:assert/strict";
import { conversationReducer, createExchange, emptyConversation, historyFrom } from "../../src/hooks/conversation.js";

const answered = (over = {}) => ({
  status: "answered",
  answer: "16 weeks [1].",
  citations: [{ n: 1, chunkId: "a", title: "Handbook", text: "16 weeks" }],
  conflicts: [],
  trace: null,
  ...over,
});

function harness(send) {
  const log = [];
  return { log, exchange: createExchange({ send, dispatch: (action) => log.push(action) }) };
}

test("an answer files its sources under notebook numbers", () => {
  const state = [
    { type: "asked", id: "t1", question: "Q1", at: 1 },
    { type: "replied", id: "t1", reply: answered() },
    { type: "asked", id: "t2", question: "Q2", at: 2 },
    { type: "replied", id: "t2", reply: answered({ citations: [{ n: 1, chunkId: "b" }, { n: 2, chunkId: "a" }] }) },
  ].reduce(conversationReducer, emptyConversation);
  assert.deepEqual(state.register.map((s) => s.chunkId), ["a", "b"]);
  assert.deepEqual(state.turns[1].numbers, { 1: 2, 2: 1 });
});

test("a reply the server marks refused stays refused", () => {
  const state = [
    { type: "asked", id: "t1", question: "Q", at: 1 },
    { type: "replied", id: "t1", reply: answered({ status: "refused", citations: [] }) },
  ].reduce(conversationReducer, emptyConversation);
  assert.equal(state.turns[0].status, "refused");
});

test("history holds the last three answered turns and nothing else", () => {
  const turns = [
    ...["1", "2", "3", "4"].map((n) => ({ status: "answered", question: `q${n}`, answer: `a${n}` })),
    { status: "failed", question: "q5" },
    { status: "refused", question: "q6", answer: "no" },
  ];
  const history = historyFrom(turns);
  assert.deepEqual(history.map((m) => m.content), ["q2", "a2", "q3", "a3", "q4", "a4"]);
  assert.deepEqual([...new Set(history.map((m) => m.role))], ["user", "assistant"]);
});

test("a reply for the old person is thrown away, even if the request can't be stopped", async () => {
  let reply;
  const { log, exchange } = harness(() => new Promise((resolve) => (reply = resolve))); // ignores the signal
  exchange.start({ id: "t1", question: "Q", history: [] });
  exchange.close(); // the person changed
  reply(answered());
  await settle();
  assert.deepEqual(log, []);
});

test("a late failure for the old person is thrown away too", async () => {
  let fail;
  const { log, exchange } = harness(() => new Promise((_, reject) => (fail = reject)));
  exchange.start({ id: "t1", question: "Q", history: [] });
  exchange.close();
  fail(new Error("late"));
  await settle();
  assert.deepEqual(log, []);
});

test("closing stops the request on the wire", () => {
  let signal;
  const { exchange } = harness((_, s) => ((signal = s), new Promise(() => {})));
  exchange.start({ id: "t1", question: "Q", history: [] });
  exchange.close();
  assert.equal(signal.aborted, true);
});

test("stopping marks the turn as stopped at once and ignores what follows", async () => {
  let reply;
  const { log, exchange } = harness(() => new Promise((resolve) => (reply = resolve)));
  exchange.start({ id: "t1", question: "Q", history: [] });
  exchange.stop();
  reply(answered());
  await settle();
  assert.deepEqual(log, [{ type: "stopped", id: "t1" }]);
});

test("one question at a time", () => {
  const { exchange } = harness(() => new Promise(() => {}));
  assert.equal(exchange.start({ id: "t1", question: "Q", history: [] }), true);
  assert.equal(exchange.start({ id: "t2", question: "Q", history: [] }), false);
});

test("can ask again after a failure, and after being closed", async () => {
  let shouldFail = true;
  const { log, exchange } = harness(async () => {
    if (shouldFail) throw new Error("No connection");
    return answered();
  });
  exchange.start({ id: "t1", question: "Q", history: [] });
  await settle();
  assert.deepEqual(log, [{ type: "failed", id: "t1", error: "No connection" }]);
  shouldFail = false;
  exchange.close();
  assert.equal(exchange.start({ id: "t1", question: "Q", history: [] }), true);
  await settle();
  assert.equal(log.at(-1).type, "replied");
});
