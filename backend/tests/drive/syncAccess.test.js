import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createTestDb } from "../helpers/db.js";
import { addMember } from "../helpers/seed.js";
import { createFakeDrive, FOLDER, grant } from "./helpers/fakeDrive.js";
import { ANA, BEN, connectedFolder, doc, OWNER, quietly } from "./helpers/setup.js";

let db;
before(async () => (db = await createTestDb()));
after(() => db.close());

for (const reportsSharing of [false, true]) {
  test(`unsharing shows up after one sync when Google ${reportsSharing ? "reports" : "never reports"} it`, async () => {
    const brain = await connectedFolder(db, { drive: createFakeDrive({ reportsSharing }) });
    brain.drive.add("plan", doc("Secret plan.", { permissions: [grant("ana@x.com"), grant("ben@x.com")] }));
    await brain.sync();
    assert.deepEqual(await brain.seenBy(ANA), ["plan"]);

    brain.drive.share("plan", [grant("ben@x.com")]);
    const stats = await brain.sync();
    assert.deepEqual(await brain.seenBy(ANA), []);
    assert.deepEqual(await brain.seenBy(BEN), ["plan"]);
    assert.deepEqual([stats.updated, stats.embedded], [1, 0]);
  });
}

test("unsharing a parent folder removes access to everything below it", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("sub", { parent: "root-folder", mimeType: FOLDER, permissions: [grant("ana@x.com")] });
  brain.drive.add("deep", { parent: "sub", mimeType: FOLDER });
  brain.drive.add("a", doc("Alpha.", { parent: "deep" }));
  await brain.sync();
  assert.deepEqual(await brain.seenBy(ANA), ["a"]);
  brain.drive.share("sub", []);
  await brain.sync();
  assert.deepEqual(await brain.seenBy(ANA), []);
});

test("losing sight of the permissions hides a file that was visible, and seeing them again restores it", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", doc("Alpha.", { permissions: [grant("ana@x.com")] }));
  await brain.sync();
  brain.drive.set("a", { isSharingLocked: true }); // the owner no longer lets editors share

  const hidden = await brain.sync();
  assert.deepEqual(await brain.seenBy(ANA), []);
  assert.deepEqual(await brain.seenBy(OWNER), []);
  assert.deepEqual(await brain.seenBy("admin"), ["a"]);
  assert.equal(hidden.restricted, 1);
  assert.match((await brain.document("a")).acl_note, /only admins/);

  brain.drive.set("a", { isSharingLocked: false });
  const restored = await brain.sync();
  assert.deepEqual(await brain.seenBy(ANA), ["a"]);
  assert.deepEqual([restored.restricted, restored.embedded], [0, 0]);
});

test("a file whose permissions were never readable is stored for admins only", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", doc("Alpha.", { isSharingLocked: true, permissions: [grant("ana@x.com")] }));
  await brain.sync();
  assert.deepEqual(await brain.seenBy(ANA, OWNER, "anyone"), []);
  assert.deepEqual(await brain.seenBy("admin"), ["a"]);
});

test("a shared link and a group nobody knows give access to no one, and the group is explained", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("link", doc("Link only.", { permissions: [{ type: "anyone", role: "reader", allowFileDiscovery: false }] }));
  brain.drive.add("group", doc("For HR.", { permissions: [{ type: "group", role: "reader", emailAddress: "hr@x.com" }] }));
  await brain.sync();
  assert.deepEqual(await brain.seenBy("anyone", "domain:x.com"), []);
  assert.match((await brain.document("group")).acl_note, /hr@x\.com/);
  assert.equal((await brain.document("group")).acl_status, "ok");
});

test("a grant that expires between syncs stops working", async () => {
  let now = new Date("2026-05-01T00:00:00Z");
  const brain = await connectedFolder(db, { now: () => now });
  brain.drive.add("a", doc("Alpha.", { permissions: [grant("ana@x.com", "reader", { expirationTime: "2026-05-02T00:00:00Z" })] }));
  await brain.sync();
  assert.deepEqual(await brain.seenBy(ANA), ["a"]);
  now = new Date("2026-05-03T00:00:00Z");
  await brain.sync();
  assert.deepEqual(await brain.seenBy(ANA), []);
});

test("someone given access after an edit never sees the text from before it", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", doc("Ana earns 90000."));
  await brain.sync();
  brain.drive.edit("a", "Salaries were removed.");
  brain.drive.share("a", [grant("ben@x.com")]);
  brain.drive.fail((path) => path === "files/a/export");
  await quietly(() => brain.sync());
  assert.deepEqual(await brain.textSeenBy(BEN), []); // the old text is still stored, but not for him

  brain.drive.heal();
  await brain.sync();
  assert.deepEqual(await brain.textSeenBy(BEN), ["Salaries were removed."]);
});

test("someone removed while a file is being read doesn't get the text that was read", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", doc("New secret.", { permissions: [grant("ana@x.com")] }));
  brain.drive.hooks.afterRequest = (path) => {
    if (path === "files/a/export") brain.drive.share("a", []);
  };
  await brain.sync();
  assert.deepEqual(await brain.seenBy(ANA), []);
  assert.deepEqual(await brain.seenBy(OWNER), ["a"]);
});

test("access is taken away before anything is downloaded", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("plan", doc("Secret plan.", { permissions: [grant("ana@x.com")] }));
  await brain.sync();
  brain.drive.share("plan", []);
  brain.drive.add("aaa-new", doc("Something new."));
  let seenDuringDownload;
  brain.drive.hooks.afterRequest = async (path) => {
    if (path === "files/aaa-new/export") seenDuringDownload = await brain.seenBy(ANA);
  };
  await brain.sync();
  assert.deepEqual(seenDuringDownload, []);
});

test("shared drives: permissions are asked for per file, and their own change log is used", async () => {
  const brain = await connectedFolder(db, { driveId: "drive-1" });
  brain.drive.add("drive-1", { mimeType: FOLDER, driveId: "drive-1", permissions: [brain.drive.appGrant("organizer")] });
  brain.drive.add("a", doc("Alpha.", { driveId: "drive-1", permissions: ["ana", "p1", "p2"].map((n) => grant(`${n}@x.com`)) }));
  await brain.sync();
  assert.deepEqual(await brain.seenBy(ANA), ["a"]);
  assert.deepEqual(await brain.seenBy("user:p2@x.com"), ["a"]); // on the second page
  assert.match((await brain.source()).sync_cursor, /drive-1/);

  brain.drive.share("a", [grant("ben@x.com")]);
  await brain.sync();
  assert.deepEqual(await brain.seenBy(ANA), []);
  assert.deepEqual(await brain.seenBy(BEN), ["a"]);
});

test("shared drives: a file whose permissions can't be read right now is hidden", async () => {
  const brain = await connectedFolder(db, { driveId: "drive-1" });
  brain.drive.add("drive-1", { mimeType: FOLDER, driveId: "drive-1", permissions: [brain.drive.appGrant("organizer")] });
  for (const id of ["a", "b"]) brain.drive.add(id, doc(`Text ${id}.`, { driveId: "drive-1", permissions: [grant("ana@x.com")] }));
  await brain.sync();
  brain.drive.fail((path) => path === "files/a/permissions", { status: 503 });
  const { result: stats } = await quietly(() => brain.sync());
  assert.equal(stats.restricted, 1);
  assert.deepEqual(await brain.seenBy(ANA), ["b"]);
});

test("a group whose members another source knows gives them access, without a note", async () => {
  const brain = await connectedFolder(db);
  await addMember(db, { sourceId: brain.sourceId, email: "ana@x.com", principal: "group:ops@x.com" });
  brain.drive.add("a", doc("For ops.", { permissions: [{ type: "group", role: "reader", emailAddress: "ops@x.com" }] }));
  await brain.sync();
  assert.equal((await brain.document("a")).acl_note, null);
  assert.deepEqual(await brain.seenBy("group:ops@x.com"), ["a"]);
});
