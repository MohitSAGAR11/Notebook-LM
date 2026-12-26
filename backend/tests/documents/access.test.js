import assert from "node:assert/strict";
import { test } from "node:test";
import { describeAccess } from "../../src/documents/access.js";

const reader = (email, ...more) => ({ user: { email }, principals: [`user:${email}`, ...more] });
const labels = (grants, who, options = {}) =>
  describeAccess({ grants, ownerEmail: null, ...options }, who).map((entry) => entry.label);

const EVERY_KIND = [
  "admin",
  "user:bob@x.com",
  "slack-channel:T1/C1",
  "group:hr@x.com",
  "group:all-staff@x.com",
  "domain:x.com",
  "anyone",
];

test("labels are plain words, widest access first", () => {
  assert.deepEqual(labels(EVERY_KIND, reader("boss@x.com", "admin"), { channelName: "people-ops" }), [
    "Anyone who signs in",
    "Everyone at x.com",
    "All staff group",
    "HR group",
    "Members of #people-ops",
    "bob@x.com",
    "Admins only",
  ]);
  assert.deepEqual(labels(["slack-channel:T1/C1"], reader("a@x.com", "slack-channel:T1/C1")), [
    "Members of a Slack channel",
  ]);
});

test("a reader learns only which of their own permissions let them in", () => {
  const grants = ["user:ada@x.com", "user:bob@x.com", "group:hr@x.com", "group:layoffs-2027@x.com"];
  const shown = describeAccess({ grants, ownerEmail: "owner@x.com" }, reader("ada@x.com", "group:hr@x.com"));
  assert.deepEqual(shown, [
    { principal: "group:hr@x.com", label: "HR group" },
    { principal: "user:ada@x.com", label: "You" },
  ]);
});

test("a reader can't tell whether a file is shared with anyone else", () => {
  const ada = reader("ada@x.com");
  assert.deepEqual(labels(["user:ada@x.com"], ada), labels(["user:ada@x.com", "user:bob@x.com"], ada));
});

test("the owner and admins see every grant", () => {
  const grants = ["user:ada@x.com", "user:bob@x.com"];
  assert.deepEqual(labels(grants, reader("ada@x.com"), { ownerEmail: "ada@x.com" }), ["You", "bob@x.com"]);
  assert.deepEqual(labels(grants, reader("ada@x.com"), { ownerEmail: "Ada@X.com" }), ["You", "bob@x.com"]);
  assert.deepEqual(labels(grants, reader("root@x.com", "admin")), ["ada@x.com", "bob@x.com"]);
});

test("'Only you' is said only to someone who can see that it's true", () => {
  assert.deepEqual(labels(["user:ada@x.com"], reader("ada@x.com"), { ownerEmail: "ada@x.com" }), ["Only you"]);
  assert.deepEqual(labels(["user:ada@x.com"], reader("ada@x.com")), ["You"]);
});

test("a missing owner is nobody, not a match", () => {
  const nobody = { user: { email: null }, principals: ["group:hr@x.com"] };
  assert.deepEqual(labels(["group:hr@x.com", "user:bob@x.com"], nobody), ["HR group"]);
});
