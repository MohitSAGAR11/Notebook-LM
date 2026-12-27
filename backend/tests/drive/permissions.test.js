import assert from "node:assert/strict";
import { test } from "node:test";
import { mapPermissions, narrowestAccess, sameAccess } from "../../src/connectors/drive/permissions.js";

const NOW = new Date("2026-03-01T12:00:00Z");
const map = (permissions, options = {}) => mapPermissions(permissions, { now: NOW, ...options });
const user = (emailAddress, extra = {}) => ({ type: "user", role: "reader", emailAddress, ...extra });

test("each kind of grant becomes its own principal, sorted and without repeats", () => {
  const access = map(
    [
      user("Owner@X.com", { role: "owner" }),
      user("owner@x.com", { role: "writer" }),
      { type: "group", role: "reader", emailAddress: "HR@x.com" },
      { type: "domain", role: "reader", domain: "X.com", allowFileDiscovery: true },
      { type: "anyone", role: "reader", allowFileDiscovery: true },
    ],
    { knownGroups: new Set(["group:hr@x.com"]) },
  );
  assert.deepEqual(access, {
    status: "ok",
    principals: ["anyone", "domain:x.com", "group:hr@x.com", "user:owner@x.com"],
    note: null,
  });
});

for (const role of ["owner", "organizer", "fileOrganizer", "writer", "commenter", "reader"]) {
  test(`the ${role} role can read the file`, () => {
    assert.deepEqual(map([user("a@x.com", { role })]).principals, ["user:a@x.com"]);
  });
}

const GRANTS_NOTHING = {
  "a link anyone can open": { type: "anyone", role: "reader", allowFileDiscovery: false },
  "a public grant that doesn't say it is discoverable": { type: "anyone", role: "reader" },
  "a truthy but not true discovery flag": { type: "anyone", role: "reader", allowFileDiscovery: "false" },
  "a link the whole domain can open": { type: "domain", role: "reader", domain: "x.com", allowFileDiscovery: false },
  "a domain grant that doesn't say it is discoverable": { type: "domain", role: "reader", domain: "x.com" },
  "a domain grant without a domain": { type: "domain", role: "reader", allowFileDiscovery: true },
  "a deleted account": user("gone@x.com", { deleted: true }),
  "a deleted group": { type: "group", role: "reader", emailAddress: "g@x.com", deleted: true },
  "an expired grant": user("late@x.com", { expirationTime: "2026-03-01T11:59:59Z" }),
  "a grant expiring this instant": user("late@x.com", { expirationTime: NOW.toISOString() }),
  "a grant whose expiry can't be read": user("late@x.com", { expirationTime: "soon" }),
  "access to the folder's name only": user("peek@x.com", { view: "metadata" }),
  "access to the published version only": user("pub@x.com", { view: "published" }),
  "a role that doesn't exist yet": user("new@x.com", { role: "publishedReader" }),
  "a person without an address": { type: "user", role: "reader", displayName: "Someone" },
  "an address that isn't one": user("not an email"),
  "a kind of grant that doesn't exist yet": { type: "robot", role: "reader", emailAddress: "r@x.com" },
  "an empty entry": null,
};

for (const [name, permission] of Object.entries(GRANTS_NOTHING)) {
  test(`${name} grants nothing`, () => {
    const access = map([user("owner@x.com", { role: "owner" }), permission]);
    assert.equal(access.status, "ok");
    assert.deepEqual(access.principals, ["user:owner@x.com"]);
  });
}

test("a grant that expires later still counts", () => {
  const access = map([user("a@x.com", { expirationTime: "2026-03-01T12:00:01Z" })]);
  assert.deepEqual(access.principals, ["user:a@x.com"]);
});

for (const [name, value] of Object.entries({ missing: undefined, null: null, empty: [], "not a list": {} })) {
  test(`permissions that are ${name} are unreadable, not public or unshared`, () => {
    const access = map(value);
    assert.equal(access.status, "unreadable");
    assert.deepEqual(access.principals, []);
    assert.match(access.note, /only admins/);
  });
}

test("a file shared only with an unknown group reaches admins alone and says why", () => {
  const access = map([{ type: "group", role: "reader", emailAddress: "hr@x.com" }]);
  assert.equal(access.status, "ok");
  assert.deepEqual(access.principals, ["admin", "group:hr@x.com"]);
  assert.match(access.note, /hr@x\.com/);
});

test("the note names only the groups whose members are unknown", () => {
  const groups = ["hr@x.com", "ops@x.com"].map((emailAddress) => ({ type: "group", role: "reader", emailAddress }));
  const access = map(groups, { knownGroups: new Set(["group:ops@x.com"]) });
  assert.match(access.note, /hr@x\.com/);
  assert.doesNotMatch(access.note, /ops@x\.com/);
});

test("the app's own account is not listed as a reader", () => {
  const access = map([user("owner@x.com"), user("app@p.iam.gserviceaccount.com", { role: "writer" })], {
    ownEmail: "app@p.iam.gserviceaccount.com",
  });
  assert.deepEqual(access.principals, ["user:owner@x.com"]);
});

test("a file with no usable grant is visible to nobody", () => {
  const access = map([user("gone@x.com", { deleted: true })]);
  assert.equal(access.status, "ok");
  assert.deepEqual(access.principals, []);
});

test("narrowest access keeps only the grants present before and after", () => {
  const ok = (...principals) => ({ status: "ok", principals, note: null });
  const unreadable = { status: "unreadable", principals: ["admin"], note: "n" };
  assert.deepEqual(narrowestAccess(ok("user:a", "user:b"), ok("user:b", "user:c")).principals, ["user:b"]);
  assert.equal(narrowestAccess(ok("user:a"), unreadable).status, "unreadable");
  assert.equal(narrowestAccess(unreadable, ok("user:a")).status, "unreadable");
});

test("access is the same only when status, note and grants all match", () => {
  const base = { status: "ok", principals: ["user:a", "user:b"], note: null };
  assert.ok(sameAccess(base, { ...base, principals: ["user:b", "user:a"] }));
  assert.ok(!sameAccess(base, { ...base, principals: ["user:a"] }));
  assert.ok(!sameAccess(base, { ...base, note: "x" }));
  assert.ok(sameAccess({ status: "unreadable", principals: ["admin"], note: "x" }, { status: "unreadable", principals: [], note: "x" }));
});
