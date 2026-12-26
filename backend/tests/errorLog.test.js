import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { testCtx } from "./helpers/fakes.js";

test("the server log never quotes stored rows from a database error", async (t) => {
  // Arrange
  const failure = Object.assign(new Error("duplicate key value"), { code: "23505", detail: "Key (email)=(mia@x.com) exists" });
  const db = { kind: "postgres", query: async () => { throw failure; }, tx: async () => { throw failure; } };
  const logged = [];
  t.mock.method(console, "error", (...args) => logged.push(args.map(String).join(" "), JSON.stringify(args)));
  const server = createApp(testCtx({ db })).listen(0);
  t.after(() => server.close());

  // Act
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/personas`);

  // Assert
  assert.equal(res.status, 500);
  assert.match(logged.join("\n"), /23505.*duplicate key/s);
  assert.doesNotMatch(logged.join("\n") + (await res.text()), /mia@x\.com/);
});
