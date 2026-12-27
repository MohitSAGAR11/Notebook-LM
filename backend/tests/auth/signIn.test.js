import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { attachUser } from "../../src/auth/middleware.js";
import { principalsForEmail } from "../../src/auth/principals.js";
import { createSessionToken } from "../../src/auth/session.js";
import { createTestDb, resetDb } from "../helpers/db.js";
import { testConfig } from "../helpers/fakes.js";
import { addSource, addUser } from "../helpers/seed.js";

let db;
let ctx;
before(async () => (db = await createTestDb()));
after(() => db.close());
beforeEach(async () => {
  await resetDb(db);
  const config = testConfig({ ADMIN_EMAILS: "boss@gmail.com", COMPANY_DOMAINS: "x.com" });
  ctx = { config, db, now: () => new Date() };
});

async function signedIn(user) {
  const queries = [];
  const watched = { ...ctx, db: { ...db, query: (sql, params) => queries.push(sql) && db.query(sql, params) } };
  const headers = { authorization: `Bearer ${await createSessionToken(ctx, user.id)}` };
  const req = { path: "/me", get: (name) => headers[name] };
  await attachUser(watched)(req, { set: () => {} }, () => {});
  return { req, queries };
}

async function join(email, ...principals) {
  const { id } = await addSource(db);
  for (const principal of principals) {
    await db.query("insert into principal_members (source_id, member_email, principal) values ($1, $2, $3)", [id, email, principal]);
  }
}

const PEOPLE = {
  "a colleague in two groups": { email: "ada@x.com", groups: ["group:hr@x.com", "slack-channel:T1/C1"] },
  "an admin": { email: "boss@gmail.com" },
  "a stranger": { email: "eve@other.org" },
  "a demo persona": { email: "ivy@demo.example", personaKey: "intern", groups: ["group:interns@demo.example"] },
  "a guest": { email: "guest-1@guest.invalid", groups: ["group:hr@x.com"] },
};

for (const [who, { email, personaKey, groups = [] }] of Object.entries(PEOPLE)) {
  test(`${who} is looked up in one round trip and sees what they saw before`, async () => {
    const user = await addUser(db, { email, personaKey });
    await join(email, ...groups);
    const { req, queries } = await signedIn(user);
    assert.equal(queries.length, 1);
    assert.deepEqual([...req.principals].sort(), [...(await principalsForEmail(ctx, email))].sort());
    assert.equal(req.user.id, user.id);
  });
}

test("a removed membership counts from the next request on", async () => {
  const user = await addUser(db, { email: "ada@x.com" });
  await join(user.email, "group:hr@x.com");
  assert.ok((await signedIn(user)).req.principals.includes("group:hr@x.com"));
  await db.query("delete from principal_members");
  assert.ok(!(await signedIn(user)).req.principals.includes("group:hr@x.com"));
});
