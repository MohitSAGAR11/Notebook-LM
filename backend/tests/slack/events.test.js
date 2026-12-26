import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import express from "express";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { principalsForEmail } from "../../src/auth/principals.js";
import { syncSlackSource } from "../../src/connectors/slack/syncSlackSource.js";
import { drainJobs } from "../../src/jobs/drainJobs.js";
import { slackEventRoutes } from "../../src/routes/slack-events.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { BOT_USER, TEAM } from "./fakeSlack.js";
import { connect, docIds, HR, members, say, SECRET, storedDocs, ts, visibleTitles, workspace } from "./setup.js";

let db;
let slack;
let ctx;
let server;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(async () => {
  await resetDb(db);
  slack = workspace();
  const connected = await connect(db, slack, { jobRetryDelaysMs: [10, 10] });
  ctx = connected.ctx;
  await syncSlackSource(ctx, connected.source);
  const app = express();
  app.use("/api/slack/events", express.raw({ type: "*/*", limit: "1mb" }), slackEventRoutes(ctx));
  app.use((err, _req, res, _next) => res.status(err.status ?? 500).json({ error: err.message }));
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
});
afterEach(() => new Promise((resolve) => server.close(resolve)));

let seq = 0;
const envelope = (event, extra = {}) => ({
  type: "event_callback",
  team_id: TEAM,
  api_app_id: "A1",
  event_id: `Ev${(seq += 1)}`,
  authorizations: [{ team_id: TEAM, user_id: BOT_USER, is_bot: true }],
  event,
  ...extra,
});
function deliver(body, { secret = SECRET, headers = {}, raw = JSON.stringify(body) } = {}) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const digest = createHmac("sha256", secret).update(`v0:${timestamp}:${raw}`).digest("hex");
  return fetch(`http://127.0.0.1:${server.address().port}/api/slack/events`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-slack-request-timestamp": timestamp, "x-slack-signature": `v0=${digest}`, ...headers },
    body: raw,
  });
}
const jobs = async () => (await db.query("select * from jobs order by id")).rows;
async function settled() {
  for (let i = 0; i < 200; i += 1) {
    const rows = await jobs();
    if (rows.every((j) => ["done", "failed"].includes(j.status))) return rows;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("jobs didn't settle");
}
async function apply(event) {
  assert.equal((await deliver(envelope(event))).status, 200);
  return settled();
}
const sees = async (email) => visibleTitles(db, await principalsForEmail(ctx, email));
const threadText = async () => (await storedDocs(db)).find((d) => d.id === `C1:${ts(0)}`)?.text;

test("answers Slack's address check, but only when it is signed", async () => {
  const reply = await deliver({ type: "url_verification", challenge: "abc123" });
  assert.equal(reply.status, 200);
  assert.equal(await reply.text(), "abc123");
  assert.equal((await deliver({ type: "url_verification", challenge: "abc123" }, { secret: "wrong" })).status, 401);
});

test("an unsigned, forged or old request changes nothing", async () => {
  const event = envelope({ type: "channel_deleted", channel: "C1" });
  const old = { "x-slack-request-timestamp": String(Math.floor(Date.now() / 1000) - 600) };
  assert.equal((await deliver(event, { secret: "wrong" })).status, 401);
  assert.equal((await deliver(event, { headers: { "x-slack-signature": "" } })).status, 401);
  assert.equal((await deliver(event, { headers: old })).status, 401);
  assert.deepEqual(await jobs(), []);
  assert.equal((await docIds(db)).length, 3);
});

test("signed nonsense is a 400, an unknown event is accepted and ignored", async () => {
  assert.equal((await deliver(null, { raw: "{not json" })).status, 400);
  assert.equal((await deliver(null, { raw: "null" })).status, 400);
  assert.equal((await deliver(envelope({ type: "reaction_added", item: {} }))).status, 200);
  assert.deepEqual(await jobs(), []);
});

test("answers before the work is done", async () => {
  let release;
  slack.next("conversations.replies", () => new Promise((resolve) => (release = () => resolve())));
  slack.editMessage("C1", ts(5), "Seven days carry over now, for everyone.");
  const reply = await deliver(envelope({ type: "message", subtype: "message_changed", channel: "C1", ts: ts(300), message: { ts: ts(5), thread_ts: ts(0), user: "U2", text: "x" } }));
  assert.equal(reply.status, 200);
  assert.match(await threadText(), /Five days/);
  while (!release) await new Promise((resolve) => setTimeout(resolve, 5));
  release();
  await settled();
  assert.match(await threadText(), /Seven days/);
});

test("the same event twice is one job", async () => {
  const event = envelope({ type: "message", channel: "C1", user: "U1", ts: ts(60), text: "x" });
  const replies = await Promise.all([deliver(event), deliver(event), deliver(event)]);
  assert.deepEqual(replies.map((r) => r.status), [200, 200, 200]);
  const rows = await settled();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].attempts, 1);
});

test("no message text is ever written to the jobs table", async () => {
  await apply({ type: "message", channel: "C1", user: "U1", ts: ts(60), text: "secret-salary-figure", blocks: [{ text: "secret-salary-figure" }] });
  assert.doesNotMatch(JSON.stringify(await jobs()), /secret-salary-figure/);
});

test("a new reply, an edit and a deletion each change the stored thread", async () => {
  slack.state.channels.C1.messages.push(say("U1", 7, "And for part-time staff?", { thread_ts: ts(0) }));
  await apply({ type: "message", channel: "C1", user: "U1", ts: ts(7), thread_ts: ts(0), text: "x" });
  assert.match(await threadText(), /part-time/);

  slack.editMessage("C1", ts(5), "Ten days carry over.");
  await apply({ type: "message", subtype: "message_changed", hidden: true, channel: "C1", ts: ts(300), message: { ts: ts(5), thread_ts: ts(0), user: "U2", text: "x" } });
  assert.match(await threadText(), /Ten days/);
  assert.doesNotMatch(await threadText(), /Five days/);

  // As documented, a deletion names the message but not its thread.
  slack.deleteMessage("C1", ts(5));
  await apply({ type: "message", subtype: "message_deleted", hidden: true, channel: "C1", ts: ts(301), deleted_ts: ts(5) });
  assert.doesNotMatch(await threadText(), /Ten days/);
  assert.match(await threadText(), /part-time/);
});

test("deleting a standalone message removes its document", async () => {
  slack.deleteMessage("C1", ts(60));
  await apply({ type: "message", subtype: "message_deleted", channel: "C1", ts: ts(300), deleted_ts: ts(60) });
  assert.ok(!(await docIds(db)).includes(`C1:${ts(60)}`));
});

test("leaving a channel ends access at once, joining gives it", async () => {
  assert.equal((await sees("ben@x.com")).length, 2);
  slack.state.channels.C1.members = ["UBOT", "U1"];
  await apply({ type: "member_left_channel", user: "U2", channel: "C1", channel_type: "C", team: TEAM });
  assert.deepEqual(await sees("ben@x.com"), []);

  slack.state.channels.C2.members.push("U2");
  await apply({ type: "member_joined_channel", user: "U2", channel: "C2", channel_type: "G", team: TEAM });
  assert.equal((await sees("ben@x.com")).length, 1);
});

test("a leaver is dropped even while Slack's list still shows them", async () => {
  await apply({ type: "member_left_channel", user: "U2", channel: "C1" });
  assert.deepEqual(await members(db, HR), ["ada@x.com"]);
});

test("when the list can't be read after a departure, the channel goes dark and the job fails with a reason", async () => {
  for (let i = 0; i < 3; i += 1) slack.next("conversations.members", () => slack.fail("missing_scope"));
  const [job] = await apply({ type: "member_left_channel", user: "U2", channel: "C1" });
  assert.deepEqual([job.status, job.attempts], ["failed", 3]);
  assert.match(job.last_error, /missing_scope/);
  assert.deepEqual(await members(db, HR), []);
});

test("a job that fails once is tried again and succeeds", async () => {
  slack.next("conversations.members", () => slack.fail("missing_scope"));
  const [job] = await apply({ type: "member_left_channel", user: "U2", channel: "C1" });
  assert.deepEqual([job.status, job.attempts, job.last_error], ["done", 2, null]);
  assert.deepEqual(await members(db, HR), ["ada@x.com"]);
});

for (const type of ["channel_archive", "group_archive", "channel_deleted", "channel_left", "group_left"]) {
  test(`${type} removes the channel's threads and members`, async () => {
    slack.state.channels.C1.isArchived = true;
    await apply({ type, channel: "C1" });
    assert.deepEqual(await docIds(db), [`C2:${ts(10)}`]);
    assert.deepEqual(await members(db, HR), []);
  });
}

test("inviting the bot reads the channel, removing it forgets the channel", async () => {
  slack.state.channels.C3 = { name: "ops", members: ["U2", BOT_USER], messages: [say("U2", 20, "The gate code changes on the first of the month.")] };
  await apply({ type: "member_joined_channel", user: BOT_USER, channel: "C3" });
  assert.ok((await docIds(db)).includes(`C3:${ts(20)}`));
  assert.ok((await sees("ben@x.com")).some((t) => t.startsWith("#ops")));

  slack.state.channels.C3.members = ["U2"];
  await apply({ type: "member_left_channel", user: BOT_USER, channel: "C3" });
  assert.ok(!(await docIds(db)).includes(`C3:${ts(20)}`));
});

test("the bot's own messages are ignored", async () => {
  await deliver(envelope({ type: "message", channel: "C1", user: BOT_USER, bot_id: "BBOT", ts: ts(400), thread_ts: ts(0), text: "x" }));
  await deliver(envelope({ type: "message", channel: "C1", user: "UX", app_id: "A1", ts: ts(401), text: "x" }));
  await deliver(envelope({ type: "message", subtype: "channel_join", channel: "C1", user: "U1", ts: ts(402), text: "x" }));
  assert.deepEqual(await jobs(), []);
});

test("an event from an unknown workspace does nothing", async () => {
  await deliver(envelope({ type: "channel_deleted", channel: "C1" }, { team_id: "TOTHER" }));
  await settled();
  assert.equal((await docIds(db)).length, 3);
});

test("jobs left by a stopped server are finished at the next start, but not for ever", async () => {
  const insert = (key, attempts) =>
    db.query("insert into jobs (kind, dedupe_key, payload, status, attempts) values ('slack_event', $1, $2, 'running', $3)", [
      key,
      JSON.stringify({ teamId: TEAM, change: "channel_gone", channelId: "C1" }),
      attempts,
    ]);
  await insert("crashed-once", 1);
  await insert("crashes-every-time", 3);
  await db.query("insert into jobs (kind, dedupe_key, payload) values ('unheard_of', 'x', '{}')");
  await drainJobs({ ...ctx }); // a new ctx is a new process
  const rows = await settled();
  assert.deepEqual(rows.map((j) => j.status), ["done", "failed", "failed"]);
  assert.match(rows[2].last_error, /no handler/);
  assert.deepEqual(await docIds(db), [`C2:${ts(10)}`]);
});

test("a job survives losing the database while it runs, without waiting for another event", async (t) => {
  t.mock.method(console, "error", () => {});
  await db.query("insert into jobs (kind, dedupe_key, payload) values ('slack_event', 'k', $1)", [
    JSON.stringify({ teamId: TEAM, change: "channel_gone", channelId: "C1" }),
  ]);
  let isDown = false;
  const flaky = {
    ...db,
    query: async (sql, params) => {
      const result = isDown ? null : await db.query(sql, params);
      if (sql.includes("attempts = attempts + 1") && result?.rows.length > 0 && !flaky.hasFailed) {
        isDown = true;
        flaky.hasFailed = true;
        setTimeout(() => (isDown = false), 30);
      }
      if (!result) throw new Error("connection lost");
      return result;
    },
    tx: async (work) => { if (isDown) throw new Error("connection lost"); return db.tx(work); },
  };
  await assert.rejects(drainJobs({ ...ctx, db: flaky, jobRetryDelaysMs: [60, 60] }), /connection lost/);
  assert.deepEqual((await settled()).map((j) => j.status), ["done"]);
});

test("without a signing secret the endpoint says so instead of accepting anything", async () => {
  const app = express();
  const bare = { ...ctx, config: { ...ctx.config, slack: {} } };
  app.use("/x", express.raw({ type: "*/*" }), slackEventRoutes(bare));
  app.use((err, _req, res, _next) => res.status(err.status ?? 500).end());
  const s = await new Promise((resolve) => { const l = app.listen(0, "127.0.0.1", () => resolve(l)); });
  const reply = await fetch(`http://127.0.0.1:${s.address().port}/x`, { method: "POST", body: "{}" });
  s.close();
  assert.equal(reply.status, 503);
});
