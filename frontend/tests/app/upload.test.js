import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import assert from "node:assert/strict";
import { createUploader, isUploading, uploadNotice } from "../../src/hooks/upload.js";

const LIMITS = { maxBytes: 100, extensions: [".txt"] };
const file = (name = "notes.txt") => ({ name, size: 5 });

/** A server whose steps the test plays by hand. */
function harness() {
  const phases = [];
  const filed = [];
  const requests = [];
  const upload = (sent, options) =>
    new Promise((resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")));
      requests.push({ sent, ...options, resolve, reject });
    });
  const uploader = createUploader({
    upload,
    onPhase: (phase) => phases.push(phase),
    onFiled: (document) => filed.push(document),
    now: () => 1000,
  });
  return { uploader, phases, filed, requests, names: () => phases.map((p) => p.name) };
}

test("a file goes from sending to reading to done, and the list is told once", async () => {
  const { uploader, filed, requests, names, phases } = harness();
  assert.equal(uploader.start([file()], LIMITS), true);
  assert.equal(uploader.isBusy(), true);
  requests[0].onProgress(0.5);
  requests[0].onSent();
  requests[0].resolve({ document: { title: "notes.txt" } });
  await settle();
  assert.equal(uploader.isBusy(), false);
  assert.deepEqual(names(), ["sending", "sending", "reading", "done"]);
  assert.equal(phases[2].since, 1000);
  assert.deepEqual(filed, [{ title: "notes.txt" }]);
});

test("cancel stops a file that is still being sent", async () => {
  const { uploader, requests, names } = harness();
  uploader.start([file()], LIMITS);
  uploader.cancel();
  await settle();
  assert.equal(requests[0].signal.aborted, true);
  assert.deepEqual(names(), ["sending", "idle"]);
});

test("cancel does nothing once the server has the file, because it would index it anyway", async () => {
  const { uploader, requests, filed } = harness();
  uploader.start([file()], LIMITS);
  requests[0].onSent();
  uploader.cancel();
  assert.equal(requests[0].signal.aborted, false);
  requests[0].resolve({ document: { title: "notes.txt" } });
  await settle();
  assert.equal(filed.length, 1);
});

test("nothing is reported after the person has left", async () => {
  const { uploader, requests, filed, names } = harness();
  uploader.start([file()], LIMITS);
  requests[0].onSent();
  uploader.close();
  requests[0].resolve({ document: { title: "private.txt" } });
  await settle();
  assert.deepEqual(names(), ["sending", "reading"]);
  assert.deepEqual(filed, []);
});

test("a second file waits until the first is finished", () => {
  const { uploader, requests } = harness();
  uploader.start([file()], LIMITS);
  assert.equal(uploader.start([file("other.txt")], LIMITS), false);
  assert.equal(requests.length, 1);
});

test("a file that can't be read, or several at once, are refused without a request", () => {
  const { uploader, requests, phases } = harness();
  uploader.start([file("photo.png")], LIMITS);
  uploader.start([file(), file("b.txt")], LIMITS);
  assert.equal(requests.length, 0);
  assert.match(phases[0].error, /photo\.png/);
  assert.match(phases[1].error, /more than one file/);
  assert.equal(phases[0].file, null);
});

test("only a failure that may pass offers the same file again", async () => {
  for (const [error, isKept] of [
    [Object.assign(new Error("Busy"), { status: 429, code: "upload_busy" }), true],
    [Object.assign(new Error("Full"), { status: 409, code: "upload_limit" }), false],
  ]) {
    const { uploader, requests, phases } = harness();
    uploader.start([file()], LIMITS);
    requests[0].reject(error);
    await settle();
    assert.deepEqual([phases.at(-1).name, phases.at(-1).error, phases.at(-1).file !== null], ["failed", error.message, isKept]);
  }
});

test("someone who left the library still hears how the upload ended", () => {
  assert.match(uploadNotice({ name: "done", document: { title: "notes.txt" } }), /“notes\.txt” is ready/);
  assert.match(uploadNotice({ name: "failed", error: "The server is full." }), /The server is full/);
  assert.equal(uploadNotice({ name: "reading", file: file() }), null);
  const drive = { status: "failed", error: new Error("“Plan” is too large.") };
  assert.match(uploadNotice({ name: "idle" }, drive), /Google Drive.*“Plan” is too large/);
  assert.equal(uploadNotice({ name: "idle" }, { status: "fetching", error: null }), null);
  assert.equal(isUploading({ name: "reading" }), true);
  assert.equal(isUploading({ name: "done" }), false);
});
