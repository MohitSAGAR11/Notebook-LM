import assert from "node:assert/strict";
import { test } from "node:test";
import { attachUser, requireAdmin, requireUser, requireWriter } from "../../src/auth/middleware.js";
import { createSessionToken, readSessionToken } from "../../src/auth/session.js";
import { createTestDb } from "../helpers/db.js";
import { testConfig } from "../helpers/fakes.js";
import { addUser } from "../helpers/seed.js";

const person = (overrides = {}) => ({ user: { isDemo: false, ...overrides }, principals: ["user:a@x.com"] });
const signedOut = { user: null, principals: [] };
const persona = person({ isDemo: true });
const admin = { ...person(), principals: ["user:a@x.com", "admin"] };

/** The status a guard answers with, or 200 when it lets the request through. */
function statusOf(guard, req) {
  let passed = false;
  try {
    guard(req, {}, () => (passed = true));
  } catch (err) {
    return err.status;
  }
  return passed ? 200 : "neither passed nor refused";
}

test("each guard lets in exactly who it should", () => {
  const table = [
    [requireUser, [401, 200, 200, 200]],
    [requireWriter, [401, 403, 200, 200]],
    [requireAdmin, [401, 403, 403, 200]],
  ];
  for (const [guard, expected] of table) {
    assert.deepEqual([signedOut, persona, person(), admin].map((req) => statusOf(guard, req)), expected, guard.name);
  }
});

test("the admin flag shown in the page doesn't open anything by itself", () => {
  assert.equal(statusOf(requireAdmin, person({ isAdmin: true })), 403);
});

test("a request carries its session id, and nothing when signed out", async () => {
  const db = await createTestDb();
  try {
    const ctx = { config: testConfig(), db, now: () => new Date() };
    const user = await addUser(db, { email: "ada@x.com" });
    const request = async (headers, path = "/me") => {
      const req = { path, get: (name) => headers[name] };
      await attachUser(ctx)(req, { set: () => {} }, () => {});
      return req;
    };
    const [laptop, phone] = [await createSessionToken(ctx, user.id), await createSessionToken(ctx, user.id)];
    const onLaptop = await request({ authorization: `Bearer ${laptop}` });
    const onPhone = await request({ authorization: `Bearer ${phone}` });

    assert.equal(onLaptop.sessionId, (await readSessionToken(ctx, laptop)).sessionId);
    assert.notEqual(onLaptop.sessionId, onPhone.sessionId);
    assert.deepEqual([onLaptop.user.id, onLaptop.principals], [onPhone.user.id, onPhone.principals]);
    assert.equal((await request({})).sessionId, null);
    assert.equal((await request({ authorization: `Bearer ${laptop}` }, "/auth/demo")).sessionId, null);
  } finally {
    await db.close();
  }
});
