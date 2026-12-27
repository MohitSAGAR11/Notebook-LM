import assert from "node:assert/strict";
import express from "express";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { actionRoutes } from "../../src/routes/actions.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { createFakeLlm } from "../helpers/fakes.js";
import { office } from "./setup.js";

let db;
let o;
let server;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(async () => {
  await resetDb(db);
  o = await office(db, { llm: createFakeLlm(["Ten days carry over [1]."]) });
  const app = express();
  app.set("trust proxy", "loopback");
  app.use(express.json());
  app.use(async (req, _res, next) => {
    // Stands in for attachUser: who is signed in comes from a test header.
    const name = req.get("x-test-user");
    Object.assign(req, name ? await o.as(name) : { user: null, principals: [] });
    if (req.get("x-test-demo")) req.user = { ...req.user, isDemo: true };
    next();
  });
  app.use("/api", actionRoutes(o.ctx));
  app.use((err, _req, res, _next) => res.status(err.status ?? 500).json({ error: err.message, code: err.code }));
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
});
afterEach(() => new Promise((resolve) => server.close(resolve)));

async function call(method, path, { as, body, headers = {} } = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method,
    headers: { "content-type": "application/json", ...(as && { "x-test-user": as }), ...headers },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test("signed-out visitors can do nothing", async () => {
  const id = "00000000-0000-4000-8000-000000000000";
  for (const [method, path] of [
    ["GET", "/actions"],
    ["POST", "/actions/slack-reply"],
    ["PATCH", `/actions/${id}`],
    ["POST", `/actions/${id}/approve`],
    ["POST", `/actions/${id}/reject`],
  ]) {
    assert.equal((await call(method, path, { body: method === "GET" ? undefined : {} })).status, 401, `${method} ${path}`);
  }
});

test("pick a thread, draft, edit, approve", async () => {
  // Ben sees nothing the channel can't. Ada does, so a draft of hers would be blocked.
  const listed = await call("GET", "/actions", { as: "ben" });
  assert.deepEqual(Object.keys(listed.body).sort(), ["actions", "channels"]);
  const hr = listed.body.channels.find((c) => c.name === "hr");
  const question = hr.threads.find((t) => t.excerpt.includes("vacation"));

  const drafted = await call("POST", "/actions/slack-reply", { as: "ben", body: { sourceId: hr.sourceId, channelId: hr.id, threadTs: question.ts } });
  assert.equal(drafted.status, 200, JSON.stringify(drafted.body));
  const { action } = drafted.body;
  assert.deepEqual(Object.keys(action).sort(), [
    "approvedText", "audience", "channelId", "channelName", "citations", "createdAt", "draft", "error", "id",
    "isSimulated", "kind", "question", "sentAt", "status", "threadExcerpt", "threadTs",
  ]);
  const edited = await call("PATCH", `/actions/${action.id}`, { as: "ben", body: { draft: "Ten days." } });
  assert.equal(edited.body.action.draft, "Ten days.");
  assert.equal((await call("POST", `/actions/${action.id}/approve`, { as: "ada", body: { text: "x" } })).status, 404);
  const sent = await call("POST", `/actions/${action.id}/approve`, { as: "ben", body: { text: "Ten days." } });
  assert.equal(sent.body.action.status, "sent");
  assert.deepEqual(o.slack.state.posted.map((p) => p.text), ["Ten days."]);
  assert.equal((await call("POST", `/actions/${action.id}/reject`, { as: "ben", body: {} })).status, 409);
});

test("bad input is a readable 400, an unknown draft a 404", async () => {
  const send = (body) => call("POST", "/actions/slack-reply", { as: "ada", body });
  assert.equal((await send({ sourceId: "nope", channelId: "C1", threadTs: "1.1" })).status, 400);
  assert.equal((await send({ ...o.thread, channelId: "C1:evil" })).status, 400);
  assert.equal((await send({ ...o.thread, threadTs: { $gt: "" } })).status, 400);
  assert.equal((await call("POST", "/actions/not-an-id/approve", { as: "ada", body: { text: "x" } })).status, 404);
  assert.equal((await call("POST", "/actions/not-an-id/approve", { as: "ada", body: {} })).status, 400);
});

test("too many drafts in a row are slowed down, one person at a time", async () => {
  const send = (as) => call("POST", "/actions/slack-reply", { as, body: {} });
  for (let i = 0; i < 10; i += 1) assert.equal((await send("ada")).status, 400);
  const limited = await send("ada");
  assert.deepEqual([limited.status, limited.body.code], [429, "rate_limited"]);
  assert.equal((await send("ben")).status, 400);
});

test("switching between demo people doesn't give a visitor more drafts", async () => {
  const send = (as, address, isDemo = true) =>
    call("POST", "/actions/slack-reply", { as, body: {}, headers: { "x-forwarded-for": address, ...(isDemo && { "x-test-demo": "1" }) } });
  const people = ["ada", "ben", "eve"];
  for (let i = 0; i < 10; i += 1) assert.equal((await send(people[i % 3], "203.0.113.7")).status, 400);
  for (const as of people) assert.equal((await send(as, "203.0.113.7")).status, 429, as);
  assert.equal((await send("ada", "198.51.100.4")).status, 400, "another visitor");
  assert.equal((await send("ada", "203.0.113.7", false)).status, 400, "a real account at the same address");
});
