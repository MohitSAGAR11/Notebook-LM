import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { verifySlackSignature } from "../../src/connectors/slack/signature.js";

// The worked example from Slack's "Verifying requests from Slack" page.
const EXAMPLE = {
  signingSecret: "8f742231b10e8888abcd99yyyzzz85a5",
  timestamp: "1531420618",
  rawBody: Buffer.from(
    "token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c",
  ),
  signature: "v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503",
  now: new Date(1531420618 * 1000),
};
const at = (seconds) => new Date((1531420618 + seconds) * 1000);

test("accepts Slack's own published example", () => {
  assert.equal(verifySlackSignature(EXAMPLE), true);
});

test("accepts a request up to five minutes old, and no older or further ahead", () => {
  assert.equal(verifySlackSignature({ ...EXAMPLE, now: at(300) }), true);
  assert.equal(verifySlackSignature({ ...EXAMPLE, now: at(-300) }), true);
  assert.equal(verifySlackSignature({ ...EXAMPLE, now: at(301) }), false);
  assert.equal(verifySlackSignature({ ...EXAMPLE, now: at(-301) }), false);
});

test("rejects a changed body, secret, timestamp or signature", () => {
  const altered = Buffer.concat([EXAMPLE.rawBody, Buffer.from("x")]);
  assert.equal(verifySlackSignature({ ...EXAMPLE, rawBody: altered }), false);
  assert.equal(verifySlackSignature({ ...EXAMPLE, signingSecret: "another" }), false);
  assert.equal(verifySlackSignature({ ...EXAMPLE, timestamp: "1531420619" }), false);
  assert.equal(verifySlackSignature({ ...EXAMPLE, signature: EXAMPLE.signature.replace("a2", "a3") }), false);
});

test("rejects missing or malformed parts instead of throwing", () => {
  for (const part of [
    { signature: undefined },
    { signature: "" },
    { signature: "v0=short" },
    { signature: EXAMPLE.signature.slice(3) },
    { timestamp: undefined },
    { timestamp: "" },
    { timestamp: "NaN" },
    { timestamp: "Infinity" },
    { rawBody: undefined },
    { signingSecret: undefined },
    { signingSecret: "" },
  ]) {
    assert.equal(verifySlackSignature({ ...EXAMPLE, ...part }), false, JSON.stringify(part));
  }
});

test("signs the raw bytes, not a decoded string", () => {
  const rawBody = Buffer.from([0x7b, 0xff, 0xfe, 0x7d]); // not valid UTF-8
  const hmac = createHmac("sha256", "s").update("v0:1531420618:").update(rawBody).digest("hex");
  assert.equal(verifySlackSignature({ ...EXAMPLE, signingSecret: "s", rawBody, signature: `v0=${hmac}` }), true);
});
