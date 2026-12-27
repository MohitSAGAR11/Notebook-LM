import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { principalsForEmail } from "../../src/auth/principals.js";
import { syncSlackSource } from "../../src/connectors/slack/syncSlackSource.js";
import { refreshThread } from "../../src/connectors/slack/threads.js";
import { openWorkspace } from "../../src/connectors/slack/workspace.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { TOKEN } from "./fakeSlack.js";
import { connect, docIds, HR, members, say, storedDocs, ts, visibleTitles, workspace } from "./setup.js";

let db;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(() => resetDb(db));

const LEADS = "slack-channel:T0TEST/C2";
const sees = async (ctx, email) => visibleTitles(db, await principalsForEmail(ctx, email));

test("one document per thread, granted to its channel only", async () => {
  const { ctx, source } = await connect(db, workspace());
  const stats = await syncSlackSource(ctx, source);

  const docs = await storedDocs(db);
  assert.deepEqual(docs.map((d) => d.id), [`C1:${ts(0)}`, `C1:${ts(60)}`, `C2:${ts(10)}`]);
  assert.equal(docs[0].title, "#hr: How many vacation days carry over?");
  assert.match(docs[0].text, /Ada Park \(.+ UTC\): How many.+Ben Ito \(.+ UTC\): Five days carry over into the next year, @Ada Park\./s);
  assert.equal(docs[0].url, `https://brain-test.slack.com/archives/C1/p${ts(0).replace(".", "")}`);
  assert.deepEqual(docs.map((d) => d.principals), [[HR], [HR], [LEADS]]);
  assert.ok(docs.every((d) => d.kind === "thread"));
  assert.deepEqual({ added: stats.added, removed: stats.removed, restricted: stats.restricted }, { added: 3, removed: 0, restricted: 0 });
});

test("a channel the bot joins while a sync runs keeps the members it just got", async () => {
  const { ctx, source } = await connect(db, workspace());
  const real = ctx.slackClientFor(source);
  let calls = 0;
  const listChannels = async () => {
    calls += 1;
    const channels = await real.listChannels();
    return calls === 1 ? channels.filter((c) => c.id !== "C2") : channels; // the first list is from before the bot joined C2
  };
  const slackClientFor = () => ({ ...real, listChannels });
  await syncSlackSource(ctx, source); // stands in for the join event: C2 has its members and threads
  await syncSlackSource({ ...ctx, slackClientFor }, source);
  assert.equal((await sees(ctx, "ada@x.com")).length, 3);
});

test("when the second channel list fails, a channel the bot was removed from is still closed", async (t) => {
  t.mock.method(console, "error", () => {});
  const { ctx, source } = await connect(db, workspace());
  await syncSlackSource(ctx, source);
  const real = ctx.slackClientFor(source);
  let calls = 0;
  const listChannels = async () => {
    calls += 1;
    if (calls > 1) throw new Error("rate limited");
    return (await real.listChannels()).filter((c) => c.id !== "C2");
  };
  const slackClientFor = () => ({ ...real, listChannels });
  await assert.rejects(syncSlackSource({ ...ctx, slackClientFor }, source), /list of channels/);
  assert.equal((await sees(ctx, "ada@x.com")).length, 2);
  assert.deepEqual(await docIds(db), [`C1:${ts(0)}`, `C1:${ts(60)}`]);
});

test("people see only the channels they are in", async () => {
  const { ctx, source } = await connect(db, workspace());
  await syncSlackSource(ctx, source);
  assert.equal((await sees(ctx, "ada@x.com")).length, 3);
  assert.equal((await sees(ctx, "ben@x.com")).length, 2);
  assert.deepEqual(await sees(ctx, "stranger@x.com"), []);
});

test("an unchanged workspace embeds nothing the second time", async () => {
  const { ctx, source } = await connect(db, workspace());
  await syncSlackSource(ctx, source);
  const before = ctx.embedder.calls.texts;
  const stats = await syncSlackSource(ctx, source);
  assert.equal(ctx.embedder.calls.texts, before);
  assert.deepEqual({ unchanged: stats.unchanged, added: stats.added, embedded: stats.embedded }, { unchanged: 3, added: 0, embedded: 0 });
});

test("edits, deletions and departures all show after one sync", async () => {
  const slack = workspace();
  const { ctx, source } = await connect(db, slack);
  await syncSlackSource(ctx, source);

  slack.editMessage("C1", ts(5), "Ten days carry over from this year.");
  slack.deleteMessage("C1", ts(60));
  slack.state.channels.C1.members = ["UBOT", "U1"];
  const stats = await syncSlackSource(ctx, source);

  assert.deepEqual({ updated: stats.updated, removed: stats.removed }, { updated: 1, removed: 1 });
  const [thread] = await storedDocs(db);
  assert.match(thread.text, /Ten days/);
  assert.doesNotMatch(thread.text, /Five days/);
  assert.deepEqual(await sees(ctx, "ben@x.com"), []);
});

test("a deleted opening message goes, its replies stay", async () => {
  const slack = workspace();
  const { ctx, source } = await connect(db, slack);
  slack.deleteMessage("C1", ts(0));
  await syncSlackSource(ctx, source);
  const thread = (await storedDocs(db)).find((d) => d.id === `C1:${ts(0)}`);
  assert.match(thread.text, /^Ben Ito/);
  assert.doesNotMatch(thread.text, /How many|deleted/);
});

test("archived channels and channels the bot left lose threads and members", async () => {
  const slack = workspace();
  const { ctx, source } = await connect(db, slack);
  await syncSlackSource(ctx, source);
  slack.state.channels.C1.isArchived = true;
  slack.state.channels.C2.members = ["U1"];
  await syncSlackSource(ctx, source);
  assert.deepEqual(await docIds(db), []);
  assert.deepEqual([...(await members(db, HR)), ...(await members(db, LEADS))], []);
});

test("members without a visible email are counted, not stored", async () => {
  const slack = workspace();
  slack.state.channels.C1.members = ["UBOT", "U1", "U3"];
  const { ctx, source } = await connect(db, slack);
  assert.equal((await syncSlackSource(ctx, source)).membersWithoutEmail, 1);
  assert.deepEqual(await members(db, HR), ["ada@x.com"]);
});

test("unreadable members: that channel goes dark, the others don't, and the sync says so", async () => {
  const slack = workspace();
  const { ctx, source } = await connect(db, slack);
  await syncSlackSource(ctx, source);
  slack.next("conversations.members", (p) => (p.channel === "C1" ? slack.fail("missing_scope") : null));
  await assert.rejects(syncSlackSource(ctx, source), (err) => /who is in #hr/.test(err.message) && err.stats.restricted === 2);
  assert.deepEqual(await sees(ctx, "ben@x.com"), []);
  assert.deepEqual(await sees(ctx, "ada@x.com"), ["#leads: We plan to close the Leeds warehouse in October."]);
});

test("a revoked token ends everyone's access", async () => {
  const slack = workspace();
  const { ctx, source } = await connect(db, slack);
  await syncSlackSource(ctx, source);
  slack.next("auth.test", () => slack.fail("account_inactive"));
  await assert.rejects(syncSlackSource(ctx, source), /account_inactive/);
  assert.deepEqual(await sees(ctx, "ada@x.com"), []);
  assert.equal((await docIds(db)).length, 3);
});

test("a token for another workspace is refused", async () => {
  const { ctx, source } = await connect(db, workspace());
  await assert.rejects(syncSlackSource(ctx, { ...source, config: { teamId: "TOTHER" } }), /different workspace/);
  assert.deepEqual(await docIds(db), []);
});

test("unreadable history never counts as deleted threads", async () => {
  const slack = workspace();
  const { ctx, source } = await connect(db, slack);
  await syncSlackSource(ctx, source);
  slack.next("conversations.history", () => slack.fail("invalid_cursor"));
  await assert.rejects(syncSlackSource(ctx, source), /messages in #hr/);
  assert.equal((await docIds(db)).length, 3);
});

test("a sync never brings back what a live event just removed, nor drops a new thread", async () => {
  const slack = workspace();
  const { ctx, source } = await connect(db, slack);
  await syncSlackSource(ctx, source);

  slack.next("conversations.history", async () => {
    // The sync gets this older copy; the live events land before it is stored.
    const url = "https://slack.com/api/conversations.history?channel=C1";
    const olderCopy = await slack.fetch(url, { headers: { authorization: `Bearer ${TOKEN}` } });
    const live = await openWorkspace(ctx, source);
    slack.deleteMessage("C1", ts(60));
    await refreshThread(ctx, live, { id: "C1", name: "hr" }, ts(60));
    slack.state.channels.C1.messages.push(say("U2", 200, "The new office opens on the first of June."));
    await refreshThread(ctx, live, { id: "C1", name: "hr" }, ts(200));
    return olderCopy;
  });
  await syncSlackSource(ctx, source);
  assert.deepEqual(await docIds(db), [`C1:${ts(0)}`, `C1:${ts(200)}`, `C2:${ts(10)}`]);
});

test("the bot's own replies are never indexed", async () => {
  const slack = workspace();
  const { ctx, source } = await connect(db, slack);
  await slack.client().postMessage({ channelId: "C1", threadTs: ts(0), text: "Posted by the app itself." });
  await syncSlackSource(ctx, source);
  assert.ok((await storedDocs(db)).every((d) => !d.text.includes("Posted by the app")));
});

test("a sync that lost its turn stops at once instead of writing older data", async () => {
  const slack = workspace();
  const { ctx, source } = await connect(db, slack);
  let turns = 3; // the start, "lunch!" (skipped as chatter), and one real thread
  const checkpoint = () => {
    turns -= 1;
    if (turns < 0) throw Object.assign(new Error("lost its turn"), { code: "lease_lost" });
  };
  await assert.rejects(syncSlackSource(ctx, source, { checkpoint }), /lost its turn/);
  assert.equal((await docIds(db)).length, 1);
});
