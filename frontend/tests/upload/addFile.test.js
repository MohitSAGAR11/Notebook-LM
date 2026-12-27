import { test } from "node:test";
import assert from "node:assert/strict";
import { createAdder } from "../../src/upload/addFile.js";
import { VECTOR_LENGTH } from "../../../backend/src/shared/searchModel.js";
import { unpacked } from "../../../backend/tests/shared/unpacked.js";

const LIMITS = { maxCharacters: 1000 };
const FILE = { name: "book.pdf", size: 5000 };
const PASSAGES = [{ heading: null, page: 1, text: "One." }, { heading: "A", page: 2, text: "Two." }];
const VECTORS = new Float32Array(2 * VECTOR_LENGTH).fill(0.5);

/** The parts an upload is made of, played by hand. */
function harness({ wish = "required", embed } = {}) {
  const calls = { read: 0, embed: 0, check: [], bodies: [] };
  const phases = [];
  let time = 1000;
  const add = createAdder({
    now: () => time,
    read: async (_file, { onPage }) => {
      calls.read += 1;
      onPage(1, 2);
      onPage(2, 2);
      return { passages: PASSAGES, room: 3, contentHash: "abc" };
    },
    embed: async (passages, { onProgress }) => {
      calls.embed += 1;
      if (embed) return embed();
      onProgress({ step: "model", fraction: 1 });
      onProgress({ step: "passages", fraction: 0 });
      time += 9000;
      onProgress({ step: "passages", fraction: 0.5 });
      return VECTORS;
    },
    check: async (json) => {
      calls.check.push(json);
      return { vectors: wish };
    },
    send: async (body, { onProgress, onSent }) => {
      calls.bodies.push(body);
      onProgress(0.5);
      onSent();
      return { document: { title: "book.pdf" } };
    },
  });
  const run = (file = FILE) => add(file, { limits: LIMITS, signal: new AbortController().signal, onPhase: (phase) => phases.push(phase) });
  const sent = async (i = 0) => unpacked(new Uint8Array(await calls.bodies[i].arrayBuffer()));
  return { run, calls, phases, sent, names: () => [...new Set(phases.map((phase) => phase.name))] };
}

test("a long file is read and prepared here, and only its text and numbers are sent", async () => {
  const { run, calls, phases, sent, names } = harness();
  assert.deepEqual(await run(), { document: { title: "book.pdf" } });
  assert.deepEqual(names(), ["reading", "preparing", "sending", "saving"]);
  assert.deepEqual(calls.check, [{ name: "book.pdf", passages: 2, room: 3, contentHash: "abc" }]);
  const { lines, vectors } = await sent();
  assert.deepEqual(lines, [{ name: "book.pdf", bytes: 5000 }, [null, 1, "One."], ["A", 2, "Two."]]);
  assert.deepEqual(vectors, VECTORS);
  assert.deepEqual(phases.find((phase) => phase.page === 2), { name: "reading", page: 2, pages: 2, progress: 1 });
  // The time left is worked out from the passages alone, not the download before them.
  assert.deepEqual(phases.findLast((phase) => phase.step === "passages"), { name: "preparing", step: "passages", progress: 0.5, spentMs: 9000 });
  assert.equal(phases.at(-1).since, 10_000);
});

test("a short file goes without vectors, so nothing has to be downloaded for it", async () => {
  const { run, calls, sent, names } = harness({ wish: "skip" });
  await run();
  assert.equal(calls.embed, 0);
  assert.equal((await sent()).vectors, null);
  assert.deepEqual(names(), ["reading", "sending", "saving"]);
});

test("when the browser can't prepare a file, the server does it if the file is short enough", async () => {
  const embed = () => Promise.reject(new Error("No engine here"));
  const wanted = harness({ wish: "wanted", embed });
  await wanted.run();
  assert.equal((await wanted.sent()).vectors, null);
  const required = harness({ wish: "required", embed });
  await assert.rejects(required.run(), /No engine here/);
  assert.equal(required.calls.bodies.length, 0);
});

test("cancelling isn't mistaken for a browser that can't", async () => {
  const embed = () => Promise.reject(new DOMException("Stopped", "AbortError"));
  const { run, calls } = harness({ wish: "wanted", embed });
  await assert.rejects(run(), { name: "AbortError" });
  assert.equal(calls.bodies.length, 0);
});

test("sending the same file again doesn't repeat the work, and another file starts afresh", async () => {
  const { run, calls, sent } = harness();
  await run();
  await run();
  assert.deepEqual([calls.read, calls.embed, calls.check.length], [1, 1, 2]);
  assert.deepEqual((await sent(1)).vectors, VECTORS);
  await run({ ...FILE });
  assert.deepEqual([calls.read, calls.embed], [2, 2]);
});
