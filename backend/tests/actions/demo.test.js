import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { approveReply, editDraft, listActions, proposeReply, rejectReply } from "../../src/actions/slackReply.js";
import { principalsForEmail } from "../../src/auth/principals.js";
import { toPublicUser } from "../../src/auth/users.js";
import { slackClientFor } from "../../src/connectors/slack/clientFor.js";
import { seedDemo } from "../../src/demo/seed.js";
import { startApp } from "../auth/app.js";
import { createTestDb } from "../helpers/db.js";
import { testConfig, testCtx } from "../helpers/fakes.js";
import { answers, office } from "./setup.js";

let db;
let ctx;
before(async () => {
  db = await createTestDb();
  const base = testCtx({ db, config: testConfig({ SLACK_BOT_TOKEN: "xoxb-real" }) });
  ctx = { ...base, slackClientFor: (source) => slackClientFor(ctx, source) };
  await seedDemo(ctx); // once: it stores the whole demo company
});
after(() => db.close());
beforeEach(() => db.query("delete from actions"));

const persona = async (key, sessionId = "session-1") => {
  const { rows } = await db.query("select * from users where persona_key = $1", [key]);
  return { user: toPublicUser(ctx.config, rows[0]), principals: await principalsForEmail(ctx, rows[0].email), sessionId };
};
const documentNamed = async (externalId) => {
  const { rows } = await db.query(
    "select d.id, d.title, c.id as chunk, c.text from documents d join chunks c on c.document_id = d.id where d.external_id = $1 limit 1",
    [externalId],
  );
  return { id: rows[0].id, title: rows[0].title, chunks: [{ id: rows[0].chunk, text: rows[0].text }] };
};
const threadIn = async (who, name) => {
  const channel = (await listActions(ctx, who)).channels.find((c) => c.name === name);
  return channel && { sourceId: channel.sourceId, channelId: channel.id, threadTs: channel.threads[0].ts };
};
const threadAbout = async (who, name, pattern) => {
  const channel = (await listActions(ctx, who)).channels.find((c) => c.name === name);
  return { sourceId: channel.sourceId, channelId: channel.id, threadTs: channel.threads.find((t) => pattern.test(t.excerpt)).ts };
};

test("a demo visitor can draft and approve, and nothing leaves the server", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("the demo must not call Slack"));
  const intern = await persona("intern");
  const thread = await threadIn(intern, "support");
  const fake = answers([await documentNamed("returns-policy")]);
  const action = await proposeReply(ctx, { ...intern, ...thread }, fake);
  assert.equal(action.isSimulated, true);
  assert.deepEqual([action.status, action.audience], ["proposed", { ok: true, reason: null, blockedDocuments: [], unknownMembers: 0 }]);
  assert.ok(fake.asked[0].question.includes("?"));

  const sent = await approveReply(ctx, { ...intern, actionId: action.id, text: "Yes, with a fee." });
  assert.deepEqual([sent.status, sent.isSimulated, sent.approvedText], ["sent", true, "Yes, with a fee."]);
  assert.equal(fetch.mock.callCount(), 0);
});

test("in the public #support channel the late return can be answered, the account on hold can't", async () => {
  const intern = await persona("intern");
  const late = await threadAbout(intern, "support", /late|return/i);
  const answered = await proposeReply(ctx, { ...intern, ...late }, answers([await documentNamed("returns-policy")]));
  assert.deepEqual([answered.status, answered.audience.reason], ["proposed", null]);

  const finance = await persona("finance");
  const onHold = await threadAbout(finance, "support", /hold/i);
  const blocked = await proposeReply(ctx, { ...finance, ...onHold }, answers([await documentNamed("credit-control-procedure")]));
  assert.deepEqual([blocked.status, blocked.audience], [
    "blocked",
    { ok: false, reason: "public_channel", blockedDocuments: ["Credit Control Procedure"], unknownMembers: 0 },
  ]);
});

test("a private demo channel may discuss what all its members can see", async () => {
  const hr = await persona("hr");
  const thread = await threadIn(hr, "people-team");
  const guide = await proposeReply(ctx, { ...hr, ...thread }, answers([await documentNamed("hr-casework-guide")]));
  assert.deepEqual([guide.status, guide.audience.reason], ["proposed", null]);
  const managersOnly = await proposeReply(ctx, { ...hr, ...thread }, answers([await documentNamed("performance-improvement-guide")]));
  assert.deepEqual([managersOnly.status, managersOnly.audience.reason], ["blocked", "members"]); // one member isn't a manager
});

test("demo people see only their own demo channels", async () => {
  const names = async (key) => (await listActions(ctx, await persona(key))).channels.map((c) => c.name);
  assert.ok(!(await names("intern")).includes("people-team"));
  assert.ok((await names("hr")).includes("people-team"));
});

test("a demo person can't touch a real workspace even with its channel's principal", async () => {
  const real = await office(db);
  const intern = await persona("intern");
  const principals = [...intern.principals, "slack-channel:T0TEST/C1"];
  await assert.rejects(proposeReply(real.ctx, { ...intern, principals, ...real.thread }, answers([real.open])), (e) => e.status === 404);
  const { channels } = await listActions(real.ctx, { ...intern, principals });
  assert.ok(!channels.some((c) => c.sourceId === real.source.id));
});

test("visitors sharing a demo person can't see or touch each other's drafts", async () => {
  const mine = await persona("intern", "session-1");
  const stranger = await persona("intern", "session-2");
  assert.equal(mine.user.id, stranger.user.id);
  const action = await proposeReply(ctx, { ...mine, ...(await threadIn(mine, "support")) }, answers([await documentNamed("returns-policy")]));
  await editDraft(ctx, { ...mine, actionId: action.id, draft: "typed by one visitor" });

  assert.deepEqual((await listActions(ctx, stranger)).actions, []);
  const target = { ...stranger, actionId: action.id };
  const isMissing = (err) => err.status === 404;
  await assert.rejects(editDraft(ctx, { ...target, draft: "x" }), isMissing);
  await assert.rejects(approveReply(ctx, { ...target, text: "x" }), isMissing);
  await assert.rejects(rejectReply(ctx, target), isMissing);

  const { actions } = await listActions(ctx, mine);
  assert.deepEqual(actions.map((a) => [a.id, a.status, a.draft]), [[action.id, "proposed", "typed by one visitor"]]);
  assert.doesNotMatch(JSON.stringify(actions), /session-1/);
});

test("two visitors signed in as the same demo person are kept apart over HTTP", async () => {
  const app = await startApp(ctx);
  try {
    const signIn = async () => (await app.call("/auth/demo", { method: "POST", json: { persona: "intern" } })).body.token;
    const [mine, stranger] = [await signIn(), await signIn()];
    const { sourceId, channelId, threadTs } = await threadIn(await persona("intern"), "support");
    const drafted = await app.call("/actions/slack-reply", { token: mine, method: "POST", json: { sourceId, channelId, threadTs } });
    assert.equal(drafted.status, 200, JSON.stringify(drafted.body));
    const path = `/actions/${drafted.body.action.id}`;

    assert.deepEqual((await app.call("/actions", { token: stranger })).body.actions, []);
    assert.equal((await app.call(path, { token: stranger, method: "PATCH", json: { draft: "x" } })).status, 404);
    assert.equal((await app.call(`${path}/approve`, { token: stranger, method: "POST", json: { text: "x" } })).status, 404);
    assert.equal((await app.call(`${path}/reject`, { token: stranger, method: "POST", json: {} })).status, 404);
    assert.equal((await app.call("/actions", { token: mine })).body.actions.length, 1);
    assert.equal((await app.call(`${path}/reject`, { token: mine, method: "POST", json: {} })).body.action.status, "rejected");
  } finally {
    await app.close();
  }
});

test("a demo request without a session is refused, never unfiltered", async () => {
  const intern = await persona("intern");
  const thread = await threadIn(intern, "support");
  const { id: actionId } = await proposeReply(ctx, { ...intern, ...thread }, answers([await documentNamed("returns-policy")]));
  for (const sessionId of [undefined, null, ""]) {
    await assert.rejects(listActions(ctx, { ...intern, sessionId }), /session/);
    await assert.rejects(rejectReply(ctx, { ...intern, sessionId, actionId }), /session/);
  }
});

test("demo drafts are deleted after a day", async () => {
  const intern = await persona("intern");
  const thread = await threadIn(intern, "support");
  const policy = await documentNamed("returns-policy");
  const make = async (age) => {
    const { id } = await proposeReply(ctx, { ...intern, ...thread }, answers([policy]));
    await db.query("update actions set created_at = now() - $2::interval where id = $1", [id, age]);
    return id;
  };
  const recent = await make("5 hours");
  await make("2 days");
  assert.deepEqual((await listActions(ctx, intern)).actions.map((a) => a.id), [recent]);
  assert.equal((await db.query("select 1 from actions")).rows.length, 1);
});
