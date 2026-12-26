import assert from "node:assert/strict";
import { test } from "node:test";
import { requireAdmin, requireUser, requireWriter } from "../../src/auth/middleware.js";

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
