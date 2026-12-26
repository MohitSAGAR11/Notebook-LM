import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import express from "express";
import { driveClientFor } from "../../src/connectors/drive/clientFor.js";
import { createDriveClient } from "../../src/connectors/drive/client.js";
import { createSlackSource } from "../../src/connectors/sources.js";
import { HttpError } from "../../src/lib/errors.js";
import { sourceRoutes } from "../../src/routes/sources.js";
import { createTestDb } from "../helpers/db.js";
import { testConfig, testCtx } from "../helpers/fakes.js";
import { addSource, addUser } from "../helpers/seed.js";
import { APP_EMAIL, createFakeDrive, GOOGLE_DOC, grant, SERVICE_ACCOUNT_JSON } from "./helpers/fakeDrive.js";
import { quietly } from "./helpers/setup.js";

let db;
let admin;
before(async () => {
  db = await createTestDb();
  admin = await addUser(db, { email: "boss@x.com" });
});
after(() => db.close());

let folders = 0;
/** An app with one shareable folder, and who is calling it. */
async function setup(t, { env = {}, principals = ["admin"], signedIn = true } = {}) {
  const drive = createFakeDrive();
  const folderId = `folder-number-${(folders += 1)}`;
  drive.folder(folderId, { name: "Company" });
  const config = testConfig(env);
  const seen = [];
  const ctx = testCtx({
    db,
    config,
    driveClientFor: (source) => {
      seen.push(source);
      driveClientFor({ config }, source); // the real lookup must find and open the key
      return createDriveClient({ credentials: SERVICE_ACCOUNT_JSON, fetch: drive.fetch, sleep: async () => {} });
    },
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = signedIn ? { id: admin.id } : null;
    req.principals = principals;
    next();
  });
  app.use(sourceRoutes(ctx));
  app.get("/after", (_req, res) => res.json({ ok: true }));
  app.use((err, _req, res, _next) => {
    res.status(err instanceof HttpError ? err.status : 500).json({ error: err.message, code: err.code });
  });
  const server = app.listen(0);
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));

  const call = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body && JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, text, body: text ? JSON.parse(text) : null };
  };
  return { ctx, drive, folderId, call, seen };
}

const PRIVATE_KEY = JSON.parse(SERVICE_ACCOUNT_JSON).private_key;
const connect = ({ call, folderId }, extra = {}) =>
  call("POST", "/sources/drive", { name: "Company files", folderId, serviceAccountJson: SERVICE_ACCOUNT_JSON, ...extra });

test("only admins reach any source route, and other routes are not affected", async (t) => {
  const visitor = await setup(t, { principals: ["user:a@x.com", "anyone"] });
  const signedOut = await setup(t, { signedIn: false, principals: [] });
  const routes = [["GET", "/sources"], ["POST", "/sources/drive"], ["POST", "/sources/slack"], ["POST", "/sources/x/sync"], ["DELETE", "/sources/x"]];
  for (const [method, path] of routes) {
    assert.equal((await visitor.call(method, path)).status, 403, path);
    assert.equal((await signedOut.call(method, path)).status, 401, path);
  }
  assert.equal((await visitor.call("GET", "/after")).status, 200);
});

test("connect a folder, sync it, see the result, remove it", async (t) => {
  const app = await setup(t);
  app.drive.add("a", { parent: app.folderId, mimeType: GOOGLE_DOC, text: "Alpha.", permissions: [grant("ana@x.com")] });

  const created = await connect(app);
  assert.equal(created.status, 201);
  assert.equal(created.body.serviceAccountEmail, APP_EMAIL);
  const { id } = created.body.source;
  assert.deepEqual(created.body.source, {
    id, connector: "drive", name: "Company files", status: "idle", lastError: null, lastSyncedAt: null, stats: null, serviceAccountEmail: APP_EMAIL,
  });

  const synced = await app.call("POST", `/sources/${id}/sync`);
  assert.equal(synced.status, 200);
  assert.equal(synced.body.source.stats.added, 1);
  assert.ok(synced.body.source.lastSyncedAt);
  assert.deepEqual((await app.call("GET", "/sources")).body.sources.find((s) => s.id === id), synced.body.source);

  assert.equal((await app.call("DELETE", `/sources/${id}`)).status, 204);
  assert.equal((await db.query("select 1 from documents where source_id = $1", [id])).rows.length, 0);
  assert.equal((await app.call("DELETE", `/sources/${id}`)).status, 404);
});

test("the key is stored sealed, opens only for its own source, and is never returned", async (t) => {
  const app = await setup(t);
  const created = await connect(app);
  const { id } = created.body.source;
  const { rows } = await db.query("select * from sources where id = $1", [id]);
  assert.ok(rows[0].credentials_sealed);
  assert.doesNotMatch(JSON.stringify(rows[0]), /PRIVATE KEY/);
  assert.equal(driveClientFor(app.ctx, rows[0]).accountEmail, APP_EMAIL);
  assert.throws(() => driveClientFor(app.ctx, { ...rows[0], id: "another" }), /can't be read/);

  const replies = [created, await app.call("GET", "/sources"), await app.call("POST", `/sources/${id}/sync`)];
  for (const { text } of replies) {
    assert.ok(!text.includes(rows[0].credentials_sealed));
    assert.doesNotMatch(text, /PRIVATE KEY|sealed/);
  }
});

test("without a pasted key the server's own key is used, and nothing is stored", async (t) => {
  const app = await setup(t, { env: { GOOGLE_SERVICE_ACCOUNT_JSON: SERVICE_ACCOUNT_JSON, ENCRYPTION_KEY: "" } });
  const created = await connect(app, { serviceAccountJson: undefined });
  assert.equal(created.status, 201);
  assert.equal(app.seen[0].credentials_sealed, null);
  assert.equal((await app.call("GET", "/sources")).body.serviceAccountEmail, APP_EMAIL);
});

test("each setup mistake gets its own explanation and connects nothing", async (t) => {
  const count = async () => (await db.query("select count(*)::int as n from sources")).rows[0].n;
  const before = await count();
  const app = await setup(t);
  app.drive.add("a-single-file-id", { text: "x", permissions: [app.drive.appGrant()] });
  app.drive.folder("viewer-only-folder", { permissions: [app.drive.appGrant("reader")] });
  app.drive.add("not-shared-folder", { mimeType: "application/vnd.google-apps.folder" });
  const brokenKey = JSON.stringify({ type: "service_account", client_email: APP_EMAIL, private_key: "top-secret" });

  const cases = [
    [{ folderId: "not-shared-folder" }, 400, new RegExp(`Share it with ${APP_EMAIL}`)],
    [{ folderId: "viewer-only-folder" }, 400, /can't see who it is shared with/],
    [{ folderId: "a-single-file-id" }, 400, /file, not a folder/],
    [{ folderId: "https://example.com/folders/abcdefghijklmnop" }, 400, /folder's link/],
    [{ folderId: "x' or name contains 'a" }, 400, /folder's link/],
    [{ name: "  " }, 400, /name/],
    [{ serviceAccountJson: "{}" }, 400, /isn't a service account key/],
    [{ serviceAccountJson: brokenKey }, 400, /isn't a service account key/],
  ];
  for (const [extra, status, message] of cases) {
    const reply = await connect(app, extra);
    assert.equal(reply.status, status, reply.text);
    assert.match(reply.body.error, message);
    assert.doesNotMatch(reply.text, /top-secret|PRIVATE KEY/);
  }
  assert.equal(await count(), before);
});

test("missing server settings are explained", async (t) => {
  const noEncryption = await setup(t, { env: { ENCRYPTION_KEY: "" } });
  const sealed = await connect(noEncryption);
  assert.deepEqual([sealed.status, /ENCRYPTION_KEY/.test(sealed.body.error)], [503, true]);
  const noKey = await setup(t);
  const missing = await connect(noKey, { serviceAccountJson: undefined });
  assert.deepEqual([missing.status, /service account key/.test(missing.body.error)], [503, true]);
});

test("a folder link works like its id, and the same folder can't be connected twice", async (t) => {
  const app = await setup(t);
  const link = `https://drive.google.com/drive/u/0/folders/${app.folderId}?usp=sharing`;
  assert.equal((await connect(app, { folderId: link })).status, 201);
  assert.equal((await connect(app)).status, 409);
});

test("the upload and demo sources are listed but can't be synced or removed", async (t) => {
  const app = await setup(t);
  const { id } = await addSource(db, { connector: "upload" });
  assert.equal((await app.call("POST", `/sources/${id}/sync`)).status, 409);
  assert.equal((await app.call("DELETE", `/sources/${id}`)).status, 400);
  assert.ok((await app.call("GET", "/sources")).body.sources.some((s) => s.id === id));
});

test("a Slack workspace is checked with Slack, sealed and stored with its team", async () => {
  const ctx = testCtx({ db });
  const tokens = [];
  const createClient = ({ token }) => {
    tokens.push(token);
    return { authTest: async () => ({ teamId: "T1", teamName: "X Co" }) };
  };
  const source = await createSlackSource(ctx, { name: "Slack", botToken: "xoxb-1" }, { createClient });
  const { rows } = await db.query("select * from sources where id = $1", [source.id]);
  assert.deepEqual(rows[0].config, { teamId: "T1", teamName: "X Co" });
  assert.ok(rows[0].credentials_sealed && !rows[0].credentials_sealed.includes("xoxb-1"));
  assert.deepEqual(tokens, ["xoxb-1"]);
  assert.doesNotMatch(JSON.stringify(source), /xoxb/);
  await assert.rejects(createSlackSource(ctx, { name: "Again", botToken: "xoxb-2" }, { createClient }), (e) => e.status === 409);
});

test("a refused or missing Slack token is explained without repeating it", async () => {
  const refuse = () => ({ authTest: async () => Promise.reject(new Error("Slack auth.test: invalid_auth")) });
  await quietly(() =>
    assert.rejects(
      createSlackSource(testCtx({ db }), { name: "S", botToken: "xoxb-bad" }, { createClient: refuse }),
      (err) => err.status === 400 && !err.message.includes("xoxb-bad"),
    ),
  );
  await assert.rejects(createSlackSource(testCtx({ db }), { name: "S" }), (err) => err.status === 503);
});
