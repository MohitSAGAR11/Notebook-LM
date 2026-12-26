import assert from "node:assert/strict";
import { test } from "node:test";
import { loadCorpus } from "../../eval/loadCorpus.js";
import { createSlackClient } from "../../src/connectors/slack/client.js";
import { slackClientFor } from "../../src/connectors/slack/clientFor.js";
import { createSlackSimulator } from "../../src/connectors/slack/simulator.js";
import { SecretBox } from "../../src/lib/crypto.js";
import { testConfig } from "../helpers/fakes.js";

const demo = { id: "s1", connector: "demo" };
const slack = (sealed = null) => ({ id: "s2", connector: "slack", credentials_sealed: sealed });
const config = testConfig({ SLACK_BOT_TOKEN: "xoxb-server" });

/** Which token a client really sends. */
async function tokenUsed(t, source, env = config) {
  let header;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    header = init.headers.authorization;
    return new Response(JSON.stringify({ ok: true, team_id: "T1", user_id: "U1" }));
  });
  await slackClientFor({ config: env }, source).authTest();
  return header;
}

test("the simulator offers everything the real client does", () => {
  const real = Object.keys(createSlackClient({ token: "x" })).sort();
  const simulated = Object.keys(createSlackSimulator({}, demo)).filter((k) => k !== "recorded").sort();
  assert.deepEqual(simulated, real);
});

test("a demo source never reaches the network", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("no network in the demo"));
  const client = slackClientFor({ config }, demo);
  const [channel] = await client.listChannels();
  const [parent] = await client.history(channel.id);
  assert.ok((await client.replies(channel.id, parent.ts)).length > 1);
  await client.postMessage({ channelId: channel.id, threadTs: parent.ts, text: "hello" });
  assert.deepEqual(client.recorded, [{ channelId: channel.id, threadTs: parent.ts, text: "hello" }]);
  assert.equal(fetch.mock.callCount(), 0);
});

test("everyone in a demo channel, and everyone who writes there, is a known person", async () => {
  const client = createSlackSimulator({}, demo);
  for (const channel of await client.listChannels()) {
    const members = await client.listMembers(channel.id);
    const threads = await Promise.all((await client.history(channel.id)).map((m) => client.replies(channel.id, m.ts)));
    for (const id of [...members, ...threads.flat().map((m) => m.user)]) assert.ok((await client.getUser(id)).email, id);
  }
  assert.equal(loadCorpus().documents.filter((d) => d.kind === "thread").length > 0, true);
});

test("a source's own token wins over the server's, and an unreadable one never falls back to it", async (t) => {
  const sealed = new SecretBox(config.encryptionKey).seal("xoxb-own", "s2");
  assert.equal(await tokenUsed(t, slack(sealed)), "Bearer xoxb-own");
  assert.equal(await tokenUsed(t, slack()), "Bearer xoxb-server");
  assert.throws(() => slackClientFor({ config }, { ...slack(sealed), id: "other" }), /can't be read/);
  assert.throws(() => slackClientFor({ config: testConfig() }, slack()), /There is no Slack token/);
  assert.throws(() => slackClientFor({ config }, { id: "s3", connector: "drive" }), /no Slack client/);
});
