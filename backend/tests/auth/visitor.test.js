import assert from "node:assert/strict";
import { test } from "node:test";
import { isVisitor } from "../../src/auth/principals.js";
import { testConfig } from "../helpers/fakes.js";

const config = testConfig({ COMPANY_DOMAINS: "acme.example" });

test("demo people and strangers are visitors, admins and company addresses are not", () => {
  assert.equal(isVisitor(config, { email: "mia@acme.example", isDemo: true, isAdmin: true }), true);
  assert.equal(isVisitor(config, { email: "someone@gmail.com", isDemo: false, isAdmin: false }), true);
  assert.equal(isVisitor(config, { email: "x@evil-acme.example", isDemo: false, isAdmin: false }), true);
  assert.equal(isVisitor(config, { email: "boss@gmail.com", isDemo: false, isAdmin: true }), false);
  assert.equal(isVisitor(config, { email: "mia@acme.example", isDemo: false, isAdmin: false }), false);
});
