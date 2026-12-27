import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { createTestDb } from "../helpers/db.js";
import { testConfig, testCtx } from "../helpers/fakes.js";
import { startApp } from "./app.js";

/**
 * Limits are counted per visitor address. Behind Render a request passes
 * Cloudflare and Render's own balancer, and each adds the address it saw.
 */
const VISITOR = "198.51.100.7";
const CLOUDFLARE = "172.70.1.1";

let db;
before(async () => (db = await createTestDb()));
after(() => db.close());

/** express-rate-limit names whom it counted, as a hash. */
async function countedAs(app, forwardedFor) {
  const { headers } = await app.call("/auth/demo", { method: "POST", json: { persona: "nobody" }, headers: { "x-forwarded-for": forwardedFor } });
  return /pk=:(.+?):/.exec(headers.get("ratelimit-policy"))[1];
}
const nameOf = (address) => btoa(createHash("sha256").update(address).digest("hex").slice(0, 12));

async function on(t, env) {
  const app = await startApp({ ...testCtx({ db }), config: testConfig(env) });
  t.after(() => app.close());
  return app;
}

test("on Render every visitor is counted by their own address", async (t) => {
  const app = await on(t, { RENDER_EXTERNAL_URL: "https://x.onrender.com" });
  for (const balancer of ["10.1.2.3", "10.9.8.7"]) {
    assert.equal(await countedAs(app, `${VISITOR}, ${CLOUDFLARE}, ${balancer}`), nameOf(VISITOR));
  }
});

test("a visitor can't pretend to be at another address", async (t) => {
  const app = await on(t, { RENDER_EXTERNAL_URL: "https://x.onrender.com" });
  assert.equal(await countedAs(app, `203.0.113.9, ${VISITOR}, ${CLOUDFLARE}, 10.1.2.3`), nameOf(VISITOR));
});

test("elsewhere one proxy is expected", async (t) => {
  assert.equal(await countedAs(await on(t, {}), `203.0.113.9, ${VISITOR}`), nameOf(VISITOR));
});
