import { test } from "node:test";
import assert from "node:assert/strict";
import { DRIVE_SCOPE, askForToken, chooseFile, driveFile } from "../../src/lib/googleDrive.js";

const TOKEN = "short-lived-token";
const LIMITS = { maxBytes: 100, extensions: [".pdf", ".md", ".txt"] };
const DOC = "application/vnd.google-apps.document";
const SHEET = "application/vnd.google-apps.spreadsheet";
const SLIDES = "application/vnd.google-apps.presentation";

/** Stands in for Google Drive and remembers what it was asked. */
function fakeDrive(reply = () => new Response("text")) {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url: new URL(url), ...init });
    return reply();
  };
  return { fetchImpl, requests };
}

const get = (doc, drive = fakeDrive(), limits = LIMITS) => driveFile({ id: "f1", ...doc }, { token: TOKEN, limits, fetchImpl: drive.fetchImpl });

test("a file that can be read as it is gets downloaded under its own name", async () => {
  const drive = fakeDrive();
  const file = await get({ name: "Lease.pdf", mimeType: "application/pdf" }, drive);
  const [{ url, headers }] = drive.requests;
  assert.equal(url.origin + url.pathname, "https://www.googleapis.com/drive/v3/files/f1");
  assert.equal(url.searchParams.get("alt"), "media");
  assert.equal(headers.Authorization, `Bearer ${TOKEN}`);
  assert.ok(!url.href.includes(TOKEN));
  assert.deepEqual([file.name, await file.text()], ["Lease.pdf", "text"]);
});

test("Google's own formats are exported to one the server can read", async () => {
  for (const [mimeType, exported, name] of [
    [DOC, "text/markdown", "Plan 2.0.md"],
    [SHEET, "application/pdf", "Plan 2.0.pdf"],
    [SLIDES, "application/pdf", "Plan 2.0.pdf"],
  ]) {
    const drive = fakeDrive();
    const file = await get({ name: "Plan 2.0", mimeType }, drive);
    assert.equal(drive.requests[0].url.pathname, "/drive/v3/files/f1/export");
    assert.equal(drive.requests[0].url.searchParams.get("mimeType"), exported);
    assert.equal(file.name, name);
  }
});

test("a name without a usable ending gets the one its type calls for", async () => {
  const named = async (name, mimeType) => (await get({ name, mimeType })).name;
  assert.equal(await named("Scan", "application/pdf"), "Scan.pdf");
  assert.equal(await named("notes", "text/plain"), "notes.txt");
  assert.equal(await named("README.MD", "text/plain"), "README.MD");
});

test("a file id can't change the address that is asked", async () => {
  const drive = fakeDrive();
  await get({ id: "../about?x=1#", name: "a.txt", mimeType: "text/plain" }, drive);
  assert.equal(drive.requests[0].url.pathname, "/drive/v3/files/..%2Fabout%3Fx%3D1%23");
});

test("a file over the limit, or of a type the server can't read, is refused before the download", async () => {
  const drive = fakeDrive();
  await assert.rejects(get({ name: "Big.pdf", mimeType: "application/pdf", sizeBytes: 101 }, drive), /Big\.pdf.*limit is 100 B/);
  await assert.rejects(get({ name: "Photo.png", mimeType: "image/png" }, drive), /can't be read/);
  assert.equal(drive.requests.length, 0);
});

test("what went wrong at Google is said in plain words", async () => {
  const failing = (status, reason) =>
    fakeDrive(() => Response.json({ error: { message: "internal words", errors: [{ reason }] } }, { status }));
  const doc = { name: "Plan", mimeType: DOC };
  await assert.rejects(get(doc, failing(403, "exportSizeLimitExceeded")), /too large for Google to export/);
  await assert.rejects(get(doc, failing(404, "notFound")), (err) => /“Plan”/.test(err.message) && !/internal words/.test(err.message));
  await assert.rejects(get(doc, { fetchImpl: () => Promise.reject(new TypeError("Failed to fetch")) }), /Couldn't reach Google Drive/);
});

/** Google's sign-in window, played by `answer`. */
const oauth2 = (answer) => ({
  initTokenClient: (settings) => ({ requestAccessToken: () => answer(settings) }),
  hasGrantedAllScopes: ({ scope }, wanted) => scope.split(" ").includes(wanted),
});

test("only access to picked files is asked for", async () => {
  let asked;
  const token = await askForToken(oauth2((settings) => {
    asked = settings;
    settings.callback({ access_token: TOKEN, scope: `openid ${DRIVE_SCOPE}` });
  }), "client-id");
  assert.equal(token, TOKEN);
  assert.deepEqual([asked.client_id, asked.scope], ["client-id", "https://www.googleapis.com/auth/drive.file"]);
});

test("closing Google's window is no error, a blocked window or a missing permission is", async () => {
  const outcome = (answer) => askForToken(oauth2(answer), "client-id");
  assert.equal(await outcome((s) => s.error_callback({ type: "popup_closed" })), null);
  assert.equal(await outcome((s) => s.callback({ error: "access_denied" })), null);
  await assert.rejects(outcome((s) => s.error_callback({ type: "popup_failed_to_open" })), /blocked/);
  await assert.rejects(outcome((s) => s.callback({ access_token: TOKEN, scope: "openid" })), /tick/);
  await assert.rejects(outcome((s) => s.callback({ error: "server_error" })), /Google/);
});

/** Records what Google's file window is set up with. */
function fakePicker(result) {
  const calls = [];
  const chain = (name) =>
    new Proxy({}, {
      get: (_target, method) => (...args) => {
        calls.push([`${name}.${String(method)}`, ...args]);
        return chain(name);
      },
    });
  class DocsView {
    constructor() { return chain("view"); }
  }
  class PickerBuilder {
    constructor() {
      let callback;
      const builder = new Proxy({}, {
        get: (_target, method) => (...args) => {
          calls.push([`builder.${String(method)}`, ...args]);
          if (method === "setCallback") [callback] = args;
          if (method !== "build") return builder;
          return {
            setVisible: (isVisible) => {
              calls.push(["dialog.setVisible", isVisible]);
              if (isVisible) result?.forEach((data) => callback(data));
            },
            dispose: () => calls.push(["dialog.dispose"]),
          };
        },
      });
      return builder;
    }
  }
  const picker = { DocsView, PickerBuilder, ViewId: { DOCS: "all" }, DocsViewMode: { LIST: "list" }, Action: { PICKED: "picked", CANCEL: "cancel", ERROR: "error" } };
  const argsOf = (name) => calls.find(([call]) => call === name)?.slice(1);
  return { picker, calls, argsOf };
}

const SETUP = { token: TOKEN, apiKey: "browser-key", appId: "123456", origin: "https://site.example" };

test("the file window opens with this site's key and gives back the one file picked", async () => {
  const doc = { id: "f1", name: "Plan", mimeType: DOC };
  const { picker, argsOf } = fakePicker([{ action: "loaded" }, { action: "picked", docs: [doc] }]);
  assert.deepEqual(await chooseFile(picker, SETUP), doc);
  assert.deepEqual(argsOf("builder.setOAuthToken"), [TOKEN]);
  assert.deepEqual(argsOf("builder.setDeveloperKey"), ["browser-key"]);
  assert.deepEqual(argsOf("builder.setAppId"), ["123456"]);
  assert.deepEqual(argsOf("builder.setOrigin"), ["https://site.example"]);
  assert.match(argsOf("view.setMimeTypes")[0], /application\/vnd\.google-apps\.document/);
  assert.ok(argsOf("dialog.dispose"));
});

test("cancelling the file window gives nothing, and leaving the page closes it", async () => {
  assert.equal(await chooseFile(fakePicker([{ action: "cancel" }]).picker, SETUP), null);
  const open = fakePicker();
  const controller = new AbortController();
  const choice = chooseFile(open.picker, { ...SETUP, signal: controller.signal });
  controller.abort();
  assert.equal(await choice, null);
  assert.ok(open.argsOf("dialog.dispose"));
  await assert.rejects(chooseFile(fakePicker([{ action: "error" }]).picker, SETUP), /file window/);
});
