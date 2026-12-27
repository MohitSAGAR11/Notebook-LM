import assert from "node:assert/strict";
import { test } from "node:test";
import { createSlackClient, SlackError } from "../../src/connectors/slack/client.js";
import { createFakeSlack, TOKEN } from "./fakeSlack.js";

const message = (n, extra = {}) => ({ type: "message", user: "U1", ts: `${1_700_000_000 + n}.000100`, text: `message ${n}`, ...extra });
const workspace = (options) =>
  createFakeSlack({
    users: {
      U1: { real_name: "Ada Park", email: "Ada@X.com" },
      U2: { real_name: "Ben Ito" },
      U3: { real_name: "Cy Roe", email: "boss@x.com", is_email_confirmed: false },
    },
    channels: { C1: { name: "hr", members: ["UBOT", "U1", "U2"], messages: [message(1), message(2), message(3)] } },
    ...options,
  });

test("authTest reports the workspace and the bot itself", async () => {
  assert.deepEqual(await workspace().client().authTest(), {
    teamId: "T0TEST",
    teamName: "Brain Test",
    userId: "UBOT",
    botId: "BBOT",
    url: "https://brain-test.slack.com/",
  });
});

test("reads every page", async () => {
  const slack = workspace({ maxPerPage: 1 });
  const client = slack.client();
  assert.deepEqual(await client.listMembers("C1"), ["UBOT", "U1", "U2"]);
  assert.equal((await client.history("C1")).length, 3);
  assert.equal(slack.callsTo("conversations.members").length, 3);
});

test("refuses a cut-off page instead of treating it as the whole list", async () => {
  const slack = workspace();
  slack.next("conversations.history", () => slack.json({ ok: true, messages: [message(1)], has_more: true }));
  await assert.rejects(slack.client().history("C1"), /incomplete_page/);
});

test("an email counts only when Slack shows it and it is confirmed", async () => {
  const client = workspace().client();
  assert.equal((await client.getUser("U1")).email, "ada@x.com");
  assert.equal((await client.getUser("U2")).email, null);
  assert.equal((await client.getUser("U3")).email, null);
});

test("waits as long as Retry-After says, then carries on", async () => {
  const slack = workspace();
  const waits = [];
  slack.next("conversations.members", () => slack.json({ ok: false, error: "ratelimited" }, { status: 429, headers: { "retry-after": "7" } }));
  const client = slack.client({ sleep: async (ms) => void waits.push(ms) });
  assert.equal((await client.listMembers("C1")).length, 3);
  assert.deepEqual(waits, [7000]);
});

test("gives up on reads after a few tries", async () => {
  const slack = workspace();
  for (let i = 0; i < 10; i += 1) slack.next("conversations.members", () => new Response("busy", { status: 503 }));
  await assert.rejects(slack.client().listMembers("C1"), SlackError);
  assert.ok(slack.callsTo("conversations.members").length <= 4);
});

test("posts as plain text in the thread, without pings, broadcasts or previews", async () => {
  const slack = workspace();
  const { ts } = await slack.client().postMessage({ channelId: "C1", threadTs: message(1).ts, text: "hello" });
  assert.ok(ts);
  assert.deepEqual(slack.state.posted, [
    { channel: "C1", thread_ts: message(1).ts, text: "hello", mrkdwn: false, link_names: false, reply_broadcast: false, unfurl_links: false, unfurl_media: false },
  ]);
});

test("never repeats a post, and says whether it may have gone through", async () => {
  const cases = [
    [() => new Response("oops", { status: 502 }), true],
    [() => { throw new TypeError("fetch failed"); }, true],
    [(slack) => slack.fail("internal_error"), true],
    [() => new Response("<html>", { status: 200 }), true],
    [(slack) => slack.fail("is_archived"), false],
    [(slack) => slack.json({ ok: false, error: "ratelimited" }, { status: 429, headers: { "retry-after": "1" } }), false],
  ];
  for (const [respond, isOutcomeUnknown] of cases) {
    const slack = workspace();
    slack.next("chat.postMessage", () => respond(slack));
    await assert.rejects(
      slack.client().postMessage({ channelId: "C1", threadTs: "1.1", text: "x" }),
      (err) => err instanceof SlackError && err.isOutcomeUnknown === isOutcomeUnknown,
    );
    assert.equal(slack.callsTo("chat.postMessage").length, 1);
  }
});

test("a hanging request is cut off", async () => {
  const hang = (_url, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  const client = createSlackClient({ token: TOKEN, fetch: hang, sleep: async () => {}, timeoutMs: 20 });
  await assert.rejects(client.postMessage({ channelId: "C1", threadTs: "1.1", text: "x" }), (err) => err.isOutcomeUnknown);
});

test("errors carry the method and code, never the token or the message", async () => {
  const slack = workspace();
  slack.next("chat.postMessage", () => slack.fail("not_in_channel"));
  const err = await slack.client().postMessage({ channelId: "C1", threadTs: "1.1", text: "salary list" }).catch((e) => e);
  assert.equal(err.code, "not_in_channel");
  assert.doesNotMatch(`${err.stack} ${JSON.stringify(err)}`, /xoxb|salary/);
});

test("needs a token", () => {
  assert.throws(() => createSlackClient({ token: "" }), /token/);
});
