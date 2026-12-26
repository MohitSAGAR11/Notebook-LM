import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createTestDb } from "../helpers/db.js";
import { FOLDER, grant } from "./helpers/fakeDrive.js";
import { ANA, BEN, connectedFolder, doc, OWNER } from "./helpers/setup.js";

let db;
before(async () => (db = await createTestDb()));
after(() => db.close());

test("the first sync brings in every supported file with its own permissions", async () => {
  const brain = await connectedFolder(db);
  const { drive } = brain;
  drive.add("sub", { parent: "root-folder", mimeType: FOLDER, permissions: [grant("ben@x.com")] });
  drive.add("handbook", doc("# Leave\n\nEveryone gets 25 days.", { name: "Handbook", permissions: [grant("ana@x.com")] }));
  drive.add("notes", { parent: "sub", name: "notes.txt", text: "The office opens at nine." });
  drive.add("readme", { parent: "sub", name: "readme.md", mimeType: "application/octet-stream", text: "# Read me\n\nStart here." });
  drive.add("photo", { parent: "sub", name: "photo.png", mimeType: "image/png", text: "x" });
  drive.add("sheet", { parent: "sub", name: "Budget", mimeType: "application/vnd.google-apps.spreadsheet" });

  const stats = await brain.sync();
  assert.deepEqual(stats, {
    added: 3, updated: 0, unchanged: 0, failed: 0, removed: 0, skipped: 2, unreadableFolders: 0, embedded: 3, restricted: 0, failures: [],
  });
  assert.deepEqual(await brain.seenBy(ANA), ["Handbook"]);
  assert.deepEqual(await brain.seenBy(BEN), ["notes.txt", "readme.md"]); // inherited from the folder
  assert.deepEqual(await brain.seenBy(OWNER), ["Handbook", "notes.txt", "readme.md"]);
  assert.deepEqual(await brain.seenBy("user:stranger@x.com", "anyone"), []);
});

test("an unchanged folder downloads and embeds nothing, and saves nothing new", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", doc("Alpha."));
  brain.drive.add("b", { parent: "root-folder", name: "b.txt", text: "Beta." });
  await brain.sync();
  const embeddedBefore = brain.ctx.embedder.calls.texts;
  brain.drive.clearRequests();

  const stats = await brain.sync();
  assert.deepEqual([stats.unchanged, stats.updated, stats.embedded], [2, 0, 0]);
  assert.equal(brain.ctx.embedder.calls.texts, embeddedBefore);
  assert.deepEqual(brain.drive.contentRequests(), []);
});

test("an edit shows up after one sync, and only the changed passage is embedded", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("policy", doc("# Meals\n\nThe limit is 30.\n\n# Hotels\n\nThe limit is 100.", { permissions: [grant("ana@x.com")] }));
  await brain.sync();
  brain.drive.edit("policy", "# Meals\n\nThe limit is 45.\n\n# Hotels\n\nThe limit is 100.");

  const stats = await brain.sync();
  assert.deepEqual([stats.updated, stats.embedded], [1, 1]);
  assert.deepEqual(await brain.textSeenBy(ANA), ["The limit is 100.", "The limit is 45."]);
});

test("an edited text file is noticed by its checksum", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", { parent: "root-folder", name: "a.txt", text: "Old." });
  await brain.sync();
  brain.drive.edit("a", "New.");
  await brain.sync();
  assert.deepEqual(await brain.textSeenBy(OWNER), ["New."]);
});

for (const [name, change] of Object.entries({
  deleted: (drive) => drive.delete("gone"),
  trashed: (drive) => drive.trash("gone"),
  "moved out of the folder": (drive) => drive.move("gone", "elsewhere"),
  "in a trashed folder": (drive) => drive.trash("sub"),
  "in a folder that was moved out": (drive) => drive.move("sub", "elsewhere"),
  "in a folder closed to the app": (drive) => drive.set("sub", { isClosed: true }),
})) {
  test(`a file that is ${name} is gone after one sync`, async () => {
    const brain = await connectedFolder(db);
    brain.drive.folder("elsewhere");
    brain.drive.add("sub", { parent: "root-folder", mimeType: FOLDER });
    brain.drive.add("gone", doc("Old news.", { parent: "sub" }));
    brain.drive.add("stays", doc("Still here."));
    await brain.sync();
    change(brain.drive);
    const stats = await brain.sync();
    assert.equal(stats.removed, 1);
    assert.equal(await brain.document("gone"), undefined);
    assert.deepEqual(await brain.textSeenBy(OWNER), ["Still here."]);
  });
}

test("a renamed file keeps its passages and gets its new title", async () => {
  const brain = await connectedFolder(db);
  brain.drive.add("a", { parent: "root-folder", name: "old.txt", text: "Same text." });
  await brain.sync();
  brain.drive.clearRequests();
  brain.drive.rename("a", "new.txt");
  const stats = await brain.sync();
  assert.deepEqual([stats.updated, stats.embedded], [1, 0]);
  assert.deepEqual(brain.drive.contentRequests(), []);
  assert.deepEqual(await brain.seenBy(OWNER), ["new.txt"]);
});
