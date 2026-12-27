import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import assert from "node:assert/strict";
import { canStop, createUploader, isUploading, uploadNotice } from "../../src/hooks/upload.js";
import { FileProblem } from "../../../backend/src/shared/fileProblems.js";

const LIMITS = { maxBytes: 100, extensions: [".txt"] };
const file = (name = "notes.txt") => ({ name, size: 5 });

/** An upload whose steps the test plays by hand. */
function harness() {
  const phases = [];
  const filed = [];
  const runs = [];
  const add = (sent, options) =>
    new Promise((resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")));
      runs.push({ sent, ...options, resolve, reject });
    });
  const uploader = createUploader({ add, onPhase: (phase) => phases.push(phase), onFiled: (document) => filed.push(document) });
  return { uploader, phases, filed, runs, names: () => phases.map((p) => p.name) };
}

test("a file goes through its steps to done, and the list is told once", async () => {
  const { uploader, filed, runs, names, phases } = harness();
  assert.equal(uploader.start([file()], LIMITS), true);
  assert.equal(uploader.isBusy(), true);
  assert.equal(runs[0].limits, LIMITS);
  for (const name of ["reading", "preparing", "sending", "saving"]) runs[0].onPhase({ name });
  runs[0].resolve({ document: { title: "notes.txt" } });
  await settle();
  assert.equal(uploader.isBusy(), false);
  assert.deepEqual(names(), ["reading", "reading", "preparing", "sending", "saving", "done"]);
  assert.equal(phases[2].file.name, "notes.txt");
  assert.deepEqual(filed, [{ title: "notes.txt" }]);
});

test("cancel stops a file that hasn't been sent completely", async () => {
  for (const name of ["reading", "preparing", "sending"]) {
    const { uploader, runs, names } = harness();
    uploader.start([file()], LIMITS);
    runs[0].onPhase({ name });
    uploader.cancel();
    await settle();
    assert.equal(runs[0].signal.aborted, true, name);
    assert.equal(names().at(-1), "idle", name);
    assert.equal(canStop({ name }), true);
  }
});

test("cancel does nothing once the server has the file, because it would store it anyway", async () => {
  const { uploader, runs, filed } = harness();
  uploader.start([file()], LIMITS);
  runs[0].onPhase({ name: "saving" });
  uploader.cancel();
  assert.equal(runs[0].signal.aborted, false);
  assert.equal(canStop({ name: "saving" }), false);
  runs[0].resolve({ document: { title: "notes.txt" } });
  await settle();
  assert.equal(filed.length, 1);
});

test("nothing is reported after the person has left, and the work stops", async () => {
  const { uploader, runs, filed, names } = harness();
  uploader.start([file()], LIMITS);
  runs[0].onPhase({ name: "saving" });
  uploader.close();
  assert.equal(runs[0].signal.aborted, true);
  runs[0].onPhase({ name: "saving" });
  runs[0].resolve({ document: { title: "private.txt" } });
  await settle();
  assert.deepEqual(names(), ["reading", "saving"]);
  assert.deepEqual(filed, []);
});

test("a second file waits until the first is finished", () => {
  const { uploader, runs } = harness();
  uploader.start([file()], LIMITS);
  assert.equal(uploader.start([file("other.txt")], LIMITS), false);
  assert.equal(runs.length, 1);
});

test("a file that can't be read, or several at once, are refused without any work", () => {
  const { uploader, runs, phases } = harness();
  uploader.start([file("photo.png")], LIMITS);
  uploader.start([file(), file("b.txt")], LIMITS);
  assert.equal(runs.length, 0);
  assert.match(phases[0].error, /photo\.png/);
  assert.match(phases[1].error, /more than one file/);
  assert.equal(phases[0].file, null);
});

test("only a failure that may pass offers the same file again", async () => {
  for (const [error, isKept] of [
    [Object.assign(new Error("Busy"), { status: 429, code: "upload_busy" }), true],
    [new Error("The search model couldn't be loaded."), true],
    [Object.assign(new Error("Full"), { status: 409, code: "upload_limit" }), false],
    [new FileProblem("locked"), false],
  ]) {
    const { uploader, runs, phases } = harness();
    uploader.start([file()], LIMITS);
    runs[0].reject(error);
    await settle();
    assert.deepEqual([phases.at(-1).name, phases.at(-1).error, phases.at(-1).file !== null], ["failed", error.message, isKept]);
  }
});

test("someone who left the library still hears how the upload ended", () => {
  assert.match(uploadNotice({ name: "done", document: { title: "notes.txt" } }), /“notes\.txt” is ready/);
  assert.match(uploadNotice({ name: "failed", error: "The server is full." }), /The server is full/);
  assert.equal(uploadNotice({ name: "saving", file: file() }), null);
  const drive = { status: "failed", error: new Error("“Plan” is too large.") };
  assert.match(uploadNotice({ name: "idle" }, drive), /Google Drive.*“Plan” is too large/);
  assert.equal(uploadNotice({ name: "idle" }, { status: "fetching", error: null }), null);
  assert.equal(isUploading({ name: "saving" }), true);
  assert.equal(isUploading({ name: "preparing" }), true);
  assert.equal(isUploading({ name: "done" }), false);
});
