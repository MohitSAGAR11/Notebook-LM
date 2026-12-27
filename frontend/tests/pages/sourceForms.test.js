import assert from "node:assert/strict";
import test from "node:test";
import {
  canManage,
  changesLine,
  folderIdFrom,
  failedFiles,
  hiddenLine,
  readDriveForm,
  readSlackForm,
  restrictedLine,
  serviceAccountEmail,
  skippedLine,
  statusOf,
} from "../../src/components/pages/sources/sourceForms.js";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz_-123";
const KEY = JSON.stringify({ type: "service_account", client_email: "sync@demo.iam.gserviceaccount.com" });

test("a folder can be pasted as a link or an id", () => {
  for (const input of [
    ID,
    `  ${ID} `,
    `https://drive.google.com/drive/folders/${ID}`,
    `https://drive.google.com/drive/u/1/folders/${ID}?usp=sharing`,
    `https://drive.google.com/open?id=${ID}`,
  ]) {
    assert.equal(folderIdFrom(input), ID, input);
  }
  for (const input of ["", "my folder", `https://example.com/folders/${ID}`, "https://drive.google.com/drive/my-drive"]) {
    assert.equal(folderIdFrom(input), null, input);
  }
});

test("the service account address comes only from a real key file", () => {
  assert.equal(serviceAccountEmail(KEY), "sync@demo.iam.gserviceaccount.com");
  for (const bad of ["", "{", "null", '{"client_email":"a@b.c"}']) assert.equal(serviceAccountEmail(bad), null);
});

test("the Drive form sends a key only when one was pasted", () => {
  assert.deepEqual(readDriveForm({ name: " Handbook ", folder: ID, key: "" }).body, { name: "Handbook", folderId: ID });
  assert.deepEqual(readDriveForm({ name: "Handbook", folder: ID, key: KEY }).body.serviceAccountJson, KEY);
  const bad = readDriveForm({ name: "", folder: "x", key: "x" });
  assert.equal(bad.body, null);
  assert.deepEqual(Object.keys(bad.problems), ["name", "folder", "key"]);
});

test("the Slack form refuses tokens that aren't bot tokens", () => {
  assert.deepEqual(readSlackForm({ name: "Ours", token: "" }).body, { name: "Ours" });
  assert.deepEqual(readSlackForm({ name: "Ours", token: "xoxb-1" }).body, { name: "Ours", botToken: "xoxb-1" });
  assert.equal(readSlackForm({ name: "Ours", token: "xoxp-1" }).body, null);
});

test("a source that never synced isn't called up to date", () => {
  assert.equal(statusOf({ connector: "drive", status: "idle", lastSyncedAt: null }).label, "Not synced yet");
  assert.equal(statusOf({ connector: "drive", status: "idle", lastSyncedAt: "2026-12-20T00:00:00Z" }).label, "Up to date");
  assert.equal(statusOf({ connector: "drive", status: "error", lastSyncedAt: "2026-12-20T00:00:00Z" }).label, "Last sync failed");
});

test("a sync that skipped broken files isn't called up to date", () => {
  const source = { connector: "drive", status: "idle", lastSyncedAt: "2026-12-20T00:00:00Z", lastError: "3 files couldn't be read." };
  assert.equal(statusOf(source).label, "Synced, with problems");
});

test("a failed sync says who can still see the affected documents", () => {
  assert.match(hiddenLine({ connector: "drive" }), /only be seen by admins until a sync works again/);
  assert.match(hiddenLine({ connector: "slack" }), /hidden from everyone until a sync works again/);
});

test("files that couldn't be read keep their reason, and there may be none", () => {
  const source = { connector: "drive", stats: { failures: [{ externalId: "a b", reason: "It is damaged." }] } };
  assert.deepEqual(failedFiles(source), [{ id: "a b", reason: "It is damaged.", href: "https://drive.google.com/open?id=a%20b" }]);
  assert.deepEqual(failedFiles({ connector: "drive", stats: null }), []);
  assert.equal(skippedLine(null), null);
  assert.match(skippedLine({ skipped: 2 }), /^2 files skipped/);
});

test("sources that never sync aren't given a sync status", () => {
  for (const connector of ["demo", "upload"]) {
    assert.equal(statusOf({ connector, status: "idle", lastSyncedAt: null }).label, "Built in");
  }
});

test("sync results say what changed, and who lost access because of unreadable permissions", () => {
  assert.equal(changesLine({ added: 3, updated: 0, removed: 1, unchanged: 40 }), "3 added, 1 removed, 40 unchanged.");
  assert.equal(changesLine({ added: 0, updated: 0, removed: 0, unchanged: 12 }), "Nothing changed, 12 unchanged.");
  assert.equal(changesLine(null), null);
  assert.equal(restrictedLine({ connector: "drive", stats: { restricted: 0 } }), null);
  assert.equal(restrictedLine({ connector: "drive", stats: null }), null);
  assert.match(restrictedLine({ connector: "drive", stats: { restricted: 2 } }), /2 documents can only be seen by admins/);
  assert.match(restrictedLine({ connector: "slack", stats: { restricted: 1 } }), /1 thread is hidden from everyone/);
});

test("the demo company and uploads can't be synced or removed here", () => {
  assert.deepEqual(["drive", "slack", "demo", "upload"].map((connector) => canManage({ connector })), [true, true, false, false]);
});
