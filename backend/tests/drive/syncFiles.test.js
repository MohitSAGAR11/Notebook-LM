import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createTestDb } from "../helpers/db.js";
import { FOLDER, SHORTCUT } from "./helpers/fakeDrive.js";
import { connectedFolder, doc, OWNER, quietly } from "./helpers/setup.js";

let db;
before(async () => (db = await createTestDb()));
after(() => db.close());

test("shortcuts are not followed", async () => {
  const brain = await connectedFolder(db);
  brain.drive.folder("outside");
  brain.drive.add("secret", doc("Outside the folder.", { parent: "outside" }));
  brain.drive.add("link", { parent: "root-folder", mimeType: SHORTCUT });
  assert.equal((await brain.sync()).skipped, 1);
  assert.equal(await brain.document("secret"), undefined);
});

test("folders in a loop don't hang the sync", async () => {
  const loopBack = { id: "root-folder", name: "Company", mimeType: FOLDER };
  const brain = await connectedFolder(db, {
    wrapClient: (client) => ({
      ...client,
      listChildren: async (id) => (id === "sub" ? [loopBack] : client.listChildren(id)),
    }),
  });
  brain.drive.add("sub", { parent: "root-folder", mimeType: FOLDER });
  brain.drive.add("a", doc("Alpha."));
  assert.equal((await brain.sync()).added, 1);
});

test("a file that can't be read as text loses its old text, says why, and isn't downloaded again", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", { parent: "root-folder", name: "a.txt", text: "Old text." });
  await brain.sync();
  brain.drive.edit("a", "bin\u0000ary");
  const first = await brain.sync();
  assert.deepEqual([first.failed, first.updated], [1, 0]);
  assert.match(first.failures[0].reason, /isn't a text file/);
  assert.deepEqual(await brain.textSeenBy(OWNER), []);

  brain.drive.clearRequests();
  const second = await brain.sync();
  assert.deepEqual(second.failures, first.failures);
  assert.deepEqual(brain.drive.contentRequests(), []);

  brain.drive.edit("a", "Readable again.");
  await brain.sync();
  assert.deepEqual(await brain.textSeenBy(OWNER), ["Readable again."]);
});

test("a file over the size cap is skipped without a download", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("big", { parent: "root-folder", name: "big.txt", text: "x", reportedSize: 21 * 1024 * 1024 });
  assert.equal((await brain.sync()).skipped, 1);
  assert.deepEqual(brain.drive.contentRequests(), []);
});

test("a Google Doc too large as markdown is read as plain text", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", doc("Many pictures here.", { markdownLimit: 5 }));
  assert.equal((await brain.sync()).added, 1);
  assert.deepEqual(brain.drive.contentRequests(), ["export:a", "export:a"]);
});

test("nothing about a file's title or text is logged when it fails", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", doc("The merger is on.", { name: "Merger plan" }));
  brain.drive.fail((path) => path === "files/a/export", { status: 403, reason: "cannotExportFile", message: "Merger plan is locked" });
  const { result: stats, lines } = await quietly(() => brain.sync());
  assert.equal(stats.failed, 1);
  assert.doesNotMatch(JSON.stringify([stats, lines]), /[Mm]erger/);
});
