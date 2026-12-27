import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as realIngest from "../../src/ingest/ingestDocument.js";
import { createTestDb } from "../helpers/db.js";
import { FOLDER, grant } from "./helpers/fakeDrive.js";
import { ANA, connectedFolder, doc, OWNER, quietly } from "./helpers/setup.js";

let db;
before(async () => (db = await createTestDb()));
after(() => db.close());

test("one failing file doesn't stop the rest, and is tried again next time", async () => {
  const brain = await connectedFolder(db);
  for (const id of ["a", "b", "c"]) brain.drive.add(id, doc(`Text ${id}.`));
  brain.drive.fail((path) => path === "files/b/export", { status: 500 });
  const { result: stats, lines } = await quietly(() => brain.sync());
  assert.deepEqual([stats.added, stats.failed], [2, 1]);
  assert.deepEqual(stats.failures.map((f) => f.externalId), ["b"]);
  assert.ok(lines.some((line) => line.includes("[drive] file b")));

  brain.drive.heal();
  assert.equal((await brain.sync()).added, 1);
  assert.deepEqual(await brain.seenBy(OWNER), ["a", "b", "c"]);
});

test("a failed download still takes access away", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", doc("Old text.", { permissions: [grant("ana@x.com")] }));
  await brain.sync();
  brain.drive.edit("a", "New text.");
  brain.drive.share("a", [grant("ben@x.com")]);
  brain.drive.fail((path) => path === "files/a/export");
  await quietly(() => brain.sync());
  assert.deepEqual(await brain.seenBy(ANA), []);
});

test("a crash halfway loses no change: the cursor moves only when everything is applied", async () => {
  const brain = await connectedFolder(db);
  for (const id of ["a", "b", "c"]) brain.drive.add(id, doc(`Text ${id}.`));
  await brain.sync();
  const cursor = (await brain.source()).sync_cursor;

  brain.drive.delete("a");
  brain.drive.edit("b", "Text b, edited.");
  brain.drive.edit("c", "Text c, edited.");
  let stored = 0;
  const diesAfterOneFile = () => {
    if (stored > 0) throw new Error("the server died");
  };
  const ingest = { ...realIngest, ingestDocument: async (...args) => realIngest.ingestDocument(...args).finally(() => (stored += 1)) };
  await assert.rejects(brain.sync({ checkpoint: diesAfterOneFile, ingest }), /the server died/);
  assert.equal(stored, 1);
  assert.equal((await brain.source()).sync_cursor, cursor);

  const stats = await brain.sync();
  assert.deepEqual([stats.updated, stats.unchanged], [1, 1]);
  assert.deepEqual(await brain.textSeenBy(OWNER), ["Text b, edited.", "Text c, edited."]);
  assert.notEqual((await brain.source()).sync_cursor, cursor);
});

test("the position in the change log is taken before the first listing", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", doc("Alpha."));
  await brain.sync();
  const order = brain.drive.requests.map((r) => r.path);
  assert.ok(order.indexOf("changes/startPageToken") < order.indexOf("files"), order.join());
});

test("a file added while the folder is being listed arrives with the next sync", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", doc("Alpha."));
  brain.drive.hooks.afterRequest = (path) => {
    if (path !== "files") return;
    brain.drive.hooks.afterRequest = null;
    brain.drive.add("late", doc("Late."));
  };
  await brain.sync();
  await brain.sync();
  assert.deepEqual(await brain.seenBy(OWNER), ["a", "late"]);
});

for (const cursor of ["not json", '{"token":"999999"}', '{"token":"abc"}']) {
  test(`an unusable cursor (${cursor}) starts over without losing or re-embedding anything`, async () => {
    const brain = await connectedFolder(db);
    brain.drive.add("a", doc("Alpha."));
    brain.drive.add("b", doc("Beta."));
    await brain.sync();
    await db.query("update sources set sync_cursor = $2 where id = $1", [brain.sourceId, cursor]);
    brain.drive.delete("b");
    const { result: stats } = await quietly(() => brain.sync());
    assert.deepEqual([stats.unchanged, stats.removed, stats.embedded], [1, 1, 0]);
    assert.match((await brain.source()).sync_cursor, /"token":"\d+"/);
  });
}

test("a folder that can't be listed hides its files instead of deleting or trusting them", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("sub", { parent: "root-folder", mimeType: FOLDER });
  brain.drive.add("inside", doc("Inside.", { parent: "sub", permissions: [grant("ana@x.com")] }));
  brain.drive.add("beside", doc("Beside.", { permissions: [grant("ana@x.com")] }));
  await brain.sync();
  brain.drive.fail((path, params) => path === "files" && params.get("q").includes("'sub'"));
  const { result: stats } = await quietly(() => brain.sync());
  assert.deepEqual([stats.removed, stats.restricted, stats.unreadableFolders], [0, 1, 1]);
  assert.deepEqual(await brain.seenBy(ANA), ["beside"]);
  assert.deepEqual(await brain.seenBy("admin"), ["inside"]);

  brain.drive.heal();
  assert.equal((await brain.sync()).embedded, 0);
  assert.deepEqual(await brain.seenBy(ANA), ["beside", "inside"]);
});

const WHOLE_FOLDER_FAILURES = {
  "the folder was unshared": (drive) => drive.share("root-folder", []),
  "the folder was deleted": (drive) => drive.delete("root-folder"),
  "the folder is in the trash": (drive) => drive.trash("root-folder"),
  "the app can't look inside any more": (drive) => drive.set("root-folder", { isClosed: true }),
  "the folder can't be listed": (drive) => drive.fail((path, params) => path === "files" && params.get("q").includes("'root-folder'")),
  "the key was revoked": (drive) => drive.revokeKey(),
  "Google is unreachable": (drive) => drive.fail(() => true, { networkError: true }),
};
for (const [name, breakIt] of Object.entries(WHOLE_FOLDER_FAILURES)) {
  test(`when ${name}, the sync fails and its files are hidden, not deleted`, async () => {
    const brain = await connectedFolder(db);
    brain.drive.add("a", doc("Alpha.", { permissions: [grant("ana@x.com")] }));
    await brain.sync();
    breakIt(brain.drive);
    await quietly(() => assert.rejects(brain.sync(), (err) => err.name === "DriveError"));
    assert.deepEqual(await brain.seenBy(ANA, OWNER), []);
    assert.deepEqual(await brain.seenBy("admin"), ["a"]);
  });
}
