import assert from "node:assert/strict";
import { test } from "node:test";
import { createDriveClient, FILE_FIELDS } from "../../src/connectors/drive/client.js";
import { APP_EMAIL, createFakeDrive, GOOGLE_DOC, grant, SERVICE_ACCOUNT_JSON } from "./helpers/fakeDrive.js";

const MAX = 1024 * 1024;

function setup(options) {
  const drive = createFakeDrive(options);
  const delays = [];
  const client = createDriveClient({
    credentials: SERVICE_ACCOUNT_JSON,
    fetch: drive.fetch,
    sleep: async (ms) => void delays.push(ms),
  });
  drive.folder("root");
  return { drive, client, delays };
}

test("signs in with the read-only scope and sends the token", async () => {
  const { drive, client } = setup(); // the fake checks the signature and the exact scope
  const file = await client.getFile("root");
  assert.equal(file.id, "root");
  assert.equal(client.accountEmail, APP_EMAIL);
  assert.equal(drive.requests[0].headers.get("authorization"), "Bearer test-access-token");
});

test("only ever sends GET requests to Drive", async () => {
  const { drive } = setup();
  const methods = [];
  const client = createDriveClient({
    credentials: SERVICE_ACCOUNT_JSON,
    fetch: (input, init) => {
      const url = String(input.url ?? input);
      if (url.includes("/drive/v3/")) methods.push(init?.method ?? "GET");
      return drive.fetch(input, init);
    },
  });
  await client.getFile("root");
  await client.listChildren("root");
  assert.deepEqual([...new Set(methods)], ["GET"]);
});

test("reads every page of children, permissions and changes", async () => {
  const { drive, client } = setup({ pageSize: 2 });
  for (const id of ["a", "b", "c", "d", "e"]) drive.add(id, { parent: "root" });
  assert.deepEqual((await client.listChildren("root")).map((f) => f.id), ["a", "b", "c", "d", "e"]);

  drive.share("a", ["1", "2", "3"].map((n) => grant(`${n}@x.com`)));
  assert.equal((await client.listPermissions("a")).length, 5);

  const { changes, nextToken } = await client.listChanges({ token: "0" });
  assert.equal(changes.length, 6);
  assert.equal(nextToken, await client.getStartPageToken());
});

test("backs off longer each time on rate limits and server errors, then succeeds", async () => {
  const { drive, client, delays } = setup();
  drive.fail((path) => path === "files/root", { status: 429, reason: "rateLimitExceeded", times: 1 });
  drive.fail((path) => path === "files/root", { status: 403, reason: "userRateLimitExceeded", times: 1 });
  drive.fail((path) => path === "files/root", { status: 503, times: 1 });
  drive.fail((path) => path === "files/root", { networkError: true, times: 1 });
  assert.equal((await client.getFile("root")).id, "root");
  assert.equal(delays.length, 4);
  assert.ok(delays.every((ms, i) => i === 0 || ms > delays[i - 1]), delays.join());
});

test("gives up after a few attempts", async () => {
  const { drive, client } = setup();
  drive.fail(() => true, { status: 500 });
  await assert.rejects(client.getFile("root"), (err) => err.isTransient && /couldn't be reached/.test(err.message));
  assert.equal(drive.requests.length, 5);
});

test("does not retry a refusal", async () => {
  const { drive, client } = setup();
  drive.fail(() => true, { status: 403, reason: "insufficientFilePermissions" });
  await assert.rejects(client.getFile("root"), (err) => err.driveStatus === 403 && !err.isTransient);
  assert.equal(drive.requests.length, 1);
});

test("a missing file and a file that isn't shared look the same: 404", async () => {
  const { drive, client } = setup();
  drive.add("private", { parent: null });
  for (const id of ["private", "nothing"]) {
    await assert.rejects(client.getFile(id), (err) => err.driveStatus === 404);
  }
});

test("errors never quote Google's message, which can contain file names", async () => {
  const { drive, client } = setup();
  drive.fail(() => true, { status: 403, reason: "cannotDownload", message: "Salaries 2026.xlsx is secret" });
  await assert.rejects(client.getFile("root"), (err) => !JSON.stringify([err.message, err.stack]).includes("Salaries"));
});

test("a revoked key gives a clear error without the key or the signed request", async () => {
  const { drive, client } = setup();
  drive.revokeKey();
  await assert.rejects(client.getFile("root"), (err) => {
    assert.match(err.message, /didn't accept the service account key/);
    assert.equal(err.cause, undefined);
    assert.doesNotMatch(err.stack, /assertion|PRIVATE KEY/);
    return !err.isTransient;
  });
});

test("stops reading a download that is larger than the cap", async () => {
  const { drive, client } = setup();
  drive.add("big", { parent: "root", text: "x".repeat(2000), reportedSize: 10 });
  await assert.rejects(client.downloadFile("big", 1000), (err) => err.reason === "tooLarge" && !err.isTransient);
  assert.equal((await client.downloadFile("big", 2000)).length, 2000);
});

test("exports a Google Doc, and reports Google's size limit", async () => {
  const { drive, client } = setup();
  drive.add("doc", { parent: "root", mimeType: GOOGLE_DOC, text: "# Hello" });
  assert.equal((await client.exportFile("doc", "text/markdown", MAX)).toString(), "# Hello");
  drive.set("doc", { markdownLimit: 1 });
  await assert.rejects(client.exportFile("doc", "text/markdown", MAX), (err) => err.reason === "exportSizeLimitExceeded");
});

test("a partial listing is an error, not a shorter list", async () => {
  const { client } = setup();
  const partial = createDriveClient({
    credentials: SERVICE_ACCOUNT_JSON,
    sleep: async () => {},
    fetch: async (input) =>
      String(input.url ?? input).includes("/token")
        ? Response.json({ access_token: "t", expires_in: 3600 })
        : Response.json({ files: [], incompleteSearch: true }),
  });
  await assert.rejects(partial.listChildren("root"), /incomplete/);
  assert.deepEqual(await client.listChildren("root"), []);
});

test("asks for the fields the permission rules depend on", () => {
  for (const field of ["allowFileDiscovery", "expirationTime", "deleted", "view", "domain", "emailAddress", "role", "type"]) {
    assert.match(FILE_FIELDS, new RegExp(`permissions\\([^)]*\\b${field}\\b`));
  }
});

for (const [name, json] of Object.entries({
  "not JSON": "hello",
  "an OAuth client": JSON.stringify({ web: { client_id: "x" } }),
  "a broken private key": JSON.stringify({ type: "service_account", client_email: APP_EMAIL, private_key: "-----BEGIN secret" }),
})) {
  test(`rejects a key file that is ${name}, without repeating it`, () => {
    assert.throws(() => createDriveClient({ credentials: json }), (err) => err.status === 400 && !err.message.includes("secret"));
  });
}
