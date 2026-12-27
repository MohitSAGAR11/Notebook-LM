import assert from "node:assert/strict";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { HOSTILE_SHAPES } from "./hostile-shapes.js";

// Linear code needs well under two seconds per shape. The quadratic pattern this
// was written for needed about half an hour, so the limit can allow for a busy machine.
const LIMIT_MS = 30_000;

/** Runs in a thread that can be stopped, so a slow pattern fails the test instead of hanging it. */
function readAll(reader) {
  const worker = new Worker(new URL("./hostile-worker.js", import.meta.url), { workerData: { reader } });
  const timings = [];
  return new Promise((resolve, reject) => {
    let timer;
    const next = ({ shape, characters, isDone }) => {
      clearTimeout(timer);
      const now = performance.now();
      if (timings.length > 0) timings.at(-1).ms = Math.round(now - timings.at(-1).from);
      if (isDone) return resolve(timings);
      timings.push({ shape, characters, from: now });
      timer = setTimeout(() => reject(new Error(`"${shape}" took more than ${LIMIT_MS} ms`)), LIMIT_MS);
    };
    worker.on("message", next);
    worker.on("error", reject);
  }).finally(() => worker.terminate());
}

for (const reader of ["chunkSections", "wholeFile"]) {
  test(`${reader} gets through every hostile shape in reasonable time`, async (t) => {
    const timings = await readAll(reader);
    assert.equal(timings.length, Object.keys(HOSTILE_SHAPES).length);
    assert.ok(timings.every(({ characters }) => characters > 1_000_000));
    const slowest = timings.toSorted((a, b) => b.ms - a.ms).slice(0, 5);
    t.diagnostic(slowest.map(({ shape, ms }) => `${shape}: ${ms} ms`).join("; "));
  });
}
