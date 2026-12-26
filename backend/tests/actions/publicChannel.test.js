import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { approveReply, checkAudience, proposeReply } from "../../src/actions/slackReply.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testConfig } from "../helpers/fakes.js";
import { addSource } from "../helpers/seed.js";
import { answers, eventsOf, office, THREAD } from "./setup.js";

/** Anyone in the workspace can open a public channel, so its member list says little about who reads a reply. */

let db;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(() => resetDb(db));

const COMPANY = "domain:x.com";
const NOTHING = "00000000-0000-4000-8000-000000000000";

/** #hr is public here, and x.com is the company's domain. */
async function publicOffice({ config = testConfig({ COMPANY_DOMAINS: "x.com" }) } = {}) {
  const o = await office(db, { config });
  o.slack.state.channels.C1.isPrivate = false;
  return { ...o, company: await o.add("Handbook", [COMPANY]) };
}
const check = (o, ...documents) =>
  checkAudience(o.ctx, { source: o.source, channelId: "C1", documentIds: documents.map((d) => d.id ?? d) });
const draft = async (o, documents, options) =>
  proposeReply(o.ctx, { ...(await o.as("ada")), ...o.thread }, answers(documents, options));
const approve = async (o, action, text = action.draft) =>
  approveReply(o.ctx, { ...(await o.as("ada")), actionId: action.id, text });
const threadDocument = async (externalId) =>
  (await db.query("select id, title from documents where external_id = $1", [externalId])).rows[0];

test("a restricted document is never posted in a public channel, even if every member can see it", async () => {
  const o = await publicOffice();
  o.slack.state.channels.C1.members = ["UBOT", "U1"]; // only Ada, who can open her own document
  for (const [documents, options] of [[[o.adaOnly], {}], [[o.company], { alsoSent: [o.adaOnly] }]]) {
    const action = await draft(o, documents, options);
    assert.equal(action.status, "blocked");
    assert.deepEqual(action.audience, { ok: false, reason: "public_channel", blockedDocuments: ["Salary bands"], unknownMembers: 0 });
    await assert.rejects(approve(o, action), (err) => err.status === 409);
  }
  assert.deepEqual(o.slack.state.posted, []);
});

test("a company-wide document can be posted in a public channel", async () => {
  const o = await publicOffice();
  const action = await draft(o, [o.company]);
  assert.deepEqual([action.status, action.audience], ["proposed", { ok: true, reason: null, blockedDocuments: [], unknownMembers: 0 }]);
  assert.equal((await approve(o, action)).status, "sent");
  assert.equal(o.slack.state.posted.length, 1);
});

test("only documents open to the whole company, or threads of the channel itself, pass", async () => {
  const o = await publicOffice();
  o.slack.state.channels.C1.members = ["UBOT", "U1"]; // Ada can see every document below
  await db.query("insert into principal_members (source_id, member_email, principal) values ($1, 'ada@x.com', 'group:hr@x.com')", [o.source.id]);
  await db.query("update users set hosted_domain = 'x.com' where email = 'ada@x.com'");
  const other = await addSource(db, { connector: "slack", name: "Other", config: { teamId: "T9" } });
  const elsewhere = await o.add("Same channel id, other workspace", ["user:ada@x.com"]);
  await db.query("update documents set source_id = $2, kind = 'thread', metadata = $3 where id = $1", [
    elsewhere.id, other.id, JSON.stringify({ channelId: "C1", threadTs: "1.1" }),
  ]);
  const posing = await o.add("A file that names the channel", ["user:ada@x.com"]);
  await db.query("update documents set source_id = $2, metadata = $3 where id = $1", [posing.id, o.source.id, JSON.stringify({ channelId: "C1" })]);

  const allowed = [o.company, await o.add("Public file", ["anyone"]), await threadDocument(`C1:${THREAD}`)];
  for (const document of allowed) assert.deepEqual([(await check(o, document)).ok, document.title], [true, document.title]);

  const { rows: privateThreads } = await db.query("select id, title from documents where metadata->>'channelId' = 'C2'");
  assert.equal(privateThreads.length, 1);
  const refused = [
    o.adaOnly,
    o.open, // shared with the channel's members only
    await o.add("HR group file", ["group:hr@x.com"]),
    await o.add("Partner file", ["domain:partner.com", "user:ada@x.com"]),
    await o.add("Unreadable permissions", ["admin", "user:ada@x.com"]),
    privateThreads[0],
    elsewhere,
    posing,
  ];
  for (const document of refused) {
    const { ok, reason, blockedDocuments } = await check(o, o.company, document);
    assert.deepEqual([ok, reason, blockedDocuments], [false, "public_channel", [document.title]]);
  }
  assert.deepEqual([(await check(o, NOTHING)).ok, (await check(o, NOTHING)).isChecked], [false, true]);
});

test("a domain counts only when COMPANY_DOMAINS names it, not because the members hold it", async () => {
  const o = await publicOffice({ config: testConfig() });
  await db.query("update users set hosted_domain = 'x.com'"); // Ada and Ben are proven members of the domain
  const inPublic = await check(o, o.company);
  assert.deepEqual([inPublic.ok, inPublic.reason], [false, "public_channel"]);
  o.slack.state.channels.C1.isPrivate = true;
  assert.equal((await check(o, o.company)).ok, true);
});

test("a guest in a public channel still can't be shown a company document", async () => {
  const o = await publicOffice();
  o.slack.state.users.U8 = { real_name: "Guest", email: "guest@partner.com" };
  o.slack.state.channels.C1.members.push("U8");
  const result = await check(o, o.company);
  assert.deepEqual([result.ok, result.reason, result.blockedDocuments], [false, "members", ["Handbook"]]);
});

test("a private channel made public after the draft blocks the approval", async () => {
  const o = await office(db);
  const action = await draft(o, [o.open]);
  assert.deepEqual([action.status, action.audience.reason], ["proposed", null]);
  o.slack.state.channels.C1.isPrivate = false;
  const refused = await approve(o, action, "Reworded.");
  assert.deepEqual([refused.status, refused.audience.reason, refused.audience.blockedDocuments], ["blocked", "public_channel", ["Leave policy"]]);
  assert.deepEqual(await eventsOf(db, action.id), ["proposed", "blocked"]);
  assert.deepEqual(o.slack.state.posted, []);
});

test("a channel that doesn't say whether it is private counts as public", async () => {
  const o = await office(db);
  assert.equal((await check(o, o.open)).ok, true);
  for (const answer of [{}, { is_private: false, is_channel: true }]) {
    o.slack.next("conversations.info", () => o.slack.json({ ok: true, channel: { id: "C1", name: "hr", ...answer } }));
    const result = await check(o, o.open);
    assert.deepEqual([result.ok, result.reason], [false, "public_channel"]);
  }
});

test("a channel shared with another company counts as public over there, and our domain means nothing to them", async () => {
  const o = await publicOffice();
  Object.assign(o.slack.state.channels.C1, { isPrivate: true, isShared: true });
  for (const document of [o.open, o.company]) {
    const result = await check(o, document);
    assert.deepEqual([result.ok, result.reason, result.blockedDocuments], [false, "public_channel", [document.title]]);
  }
  const action = await draft(o, [await o.add("Public file", ["anyone"])]);
  assert.equal((await approve(o, action)).status, "sent");
});

test("when Slack can't be asked about the channel nothing is posted, and it can be tried again", async () => {
  const o = await office(db);
  const action = await draft(o, [o.open]);
  const { fail, json } = o.slack;
  const unusable = [() => fail("missing_scope"), () => json({ ok: true }), () => json({ ok: true, channel: { id: "C1", is_private: "yes" } })];
  for (const respond of unusable) {
    o.slack.next("conversations.info", respond);
    await assert.rejects(approve(o, action), (err) => err.status === 409 && /Nothing was posted/.test(err.message));
  }
  assert.deepEqual(o.slack.state.posted, []);
  assert.equal((await approve(o, action)).status, "sent");
});
