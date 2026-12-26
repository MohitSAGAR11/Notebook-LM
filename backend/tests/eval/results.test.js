import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { versionsFor } from "../../eval/lib/commands.js";
import { findRegressions, HIT_RATE_TOLERANCE, readResult, writeResult } from "../../eval/lib/results.js";
import { EvalResultSchema } from "../../src/quality/importResults.js";

const result = (over = {}, ids = ["q1", "q2"]) => ({
  version: "v2",
  kind: "retrieval",
  label: "v2 retrieval",
  createdAt: "2026-12-27T00:00:00.000Z",
  gitSha: null,
  metrics: { hitRate5: 0.9, hitRate5All: 0.85, mrr: 0.8, latencyMsP50: 100, ...over },
  perQuestion: ids.map((id) => ({ id })),
});

test("a drop beyond the tolerance is a regression, a smaller one is not", () => {
  assert.deepEqual(findRegressions(result(), result({ hitRate5: 0.9 - HIT_RATE_TOLERANCE / 2 })), []);
  assert.equal(findRegressions(result(), result({ hitRate5: 0.9 - HIT_RATE_TOLERANCE * 2 })).length, 1);
  assert.equal(findRegressions(result(), result({ hitRate5All: 0.7 })).length, 1);
});

test("a drop of exactly the tolerance passes, whatever floating point makes of it", () => {
  for (const rate of [0.78, 0.86, 0.9, 0.94, 1]) {
    const dropped = Number((rate - HIT_RATE_TOLERANCE).toFixed(4));
    assert.deepEqual(findRegressions(result({ hitRate5: rate }), result({ hitRate5: dropped })), [], String(rate));
  }
});

test("slower or better is not a regression", () => {
  assert.deepEqual(findRegressions(result(), result({ hitRate5: 1, latencyMsP50: 9000 })), []);
});

test("different questions can't be compared, so the check fails instead of passing", () => {
  assert.match(findRegressions(result(), result({}, ["q1", "q3"]))[0], /questions changed/);
});

test("a check covers v2 with and without the reranker, and leaves the frozen v1 out", () => {
  assert.deepEqual(versionsFor({ check: true }), ["v2", "v2-small"]);
  assert.deepEqual(versionsFor({}), ["v1", "v2"]);
  assert.deepEqual(versionsFor({ noRerank: true }), ["v2-small"]);
  assert.deepEqual(versionsFor({ noRerank: true, check: true }), ["v2-small"]);
  assert.deepEqual(versionsFor({ version: "v2", check: true }), ["v2"]);
});

test("v2-small has its own results file", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "eval-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const url = await writeResult({ ...result(), version: "v2-small" }, pathToFileURL(`${dir}/`));
  assert.match(url.pathname, /\/v2-small-retrieval\.json$/);
  assert.equal(await readResult("v2", "retrieval", pathToFileURL(`${dir}/`)), null);
});

test("nothing committed is a failure, not a pass", () => {
  assert.match(findRegressions(null, result())[0], /no committed result/i);
});

test("a written result can be read back and imported", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "eval-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const url = pathToFileURL(`${dir}/`);
  await writeResult(result(), url);
  assert.deepEqual(await readResult("v2", "retrieval", url), result());
  assert.ok(EvalResultSchema.safeParse(JSON.parse(await readFile(join(dir, "v2-retrieval.json"), "utf8"))).success);
  assert.equal(await readResult("v1", "retrieval", url), null);
});
