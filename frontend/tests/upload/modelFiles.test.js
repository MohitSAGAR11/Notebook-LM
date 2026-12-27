import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadModelFiles, MODEL_FILES } from "../../src/upload/modelFiles.js";

const bytesOf = (text) => new TextEncoder().encode(text);
const entry = (text) => ({ url: `https://models.example/${text}`, bytes: bytesOf(text).length, sha256: createHash("sha256").update(text).digest("hex") });
const files = { model: entry("the model"), words: entry("the words") };

/** Servers and the browser's store, played by hand. */
function world({ answers = {}, kept = {}, isStoreClosed = false } = {}) {
  const asked = [];
  const store = new Map(Object.entries(kept));
  const fetchImpl = async (url) => {
    asked.push(url);
    const answer = answers[url] ?? url.split("/").at(-1);
    if (answer instanceof Error) throw answer;
    return answer instanceof Response ? answer : new Response(answer);
  };
  const cache = {
    match: async (url) => (store.has(url) ? new Response(store.get(url)) : undefined),
    put: async (url, response) => void store.set(url, await response.text()),
    delete: async (url) => store.delete(url),
  };
  const caches = { open: async () => (isStoreClosed ? Promise.reject(new DOMException("Not here", "SecurityError")) : cache) };
  const load = (onProgress) => loadModelFiles({ files, fetchImpl, caches, onProgress });
  return { asked, store, load };
}
const text = (bytes) => new TextDecoder().decode(bytes);

test("the files are fetched once, with progress, and come from the browser's store after that", async () => {
  const { asked, load, store } = world();
  const progress = [];
  const loaded = await load((fraction) => progress.push(fraction));
  assert.deepEqual([text(loaded.model), text(loaded.words)], ["the model", "the words"]);
  assert.equal(progress.at(-1), 1);
  assert.ok(progress.every((fraction, i) => i === 0 || fraction >= progress[i - 1]));
  assert.equal(asked.length, 2);
  await load();
  assert.equal(asked.length, 2);
  assert.equal(store.size, 2);
});

test("a file that isn't the expected one is never used or kept", async () => {
  for (const wrong of ["the modem", "the", "the model and more"]) {
    const { load, store } = world({ answers: { [files.model.url]: wrong } });
    await assert.rejects(load(), /search model couldn't be loaded/, wrong);
    assert.equal(store.has(files.model.url), false, wrong);
  }
});

test("a spoiled copy in the store is replaced", async () => {
  const { asked, load, store } = world({ kept: { [files.model.url]: "the modem" } });
  assert.equal(text((await load()).model), "the model");
  assert.equal(store.get(files.model.url), "the model");
  assert.equal(asked.length, 2);
});

test("a browser that keeps nothing, as in some private windows, can still load the files", async () => {
  assert.equal(text((await world({ isStoreClosed: true }).load()).words), "the words");
});

test("without a connection, or with an error page, the person learns what to do", async () => {
  for (const answer of [new TypeError("Failed to fetch"), new Response("Gone", { status: 404 })]) {
    await assert.rejects(world({ answers: { [files.words.url]: answer } }).load(), /Check your connection/);
  }
});

test("the engine that is downloaded is the one in the package this site is built with", () => {
  const { version } = JSON.parse(readFileSync(new URL("../../node_modules/onnxruntime-web/package.json", import.meta.url), "utf8"));
  const engine = readFileSync(new URL("../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm", import.meta.url));
  assert.ok(MODEL_FILES.engine.url.includes(`onnxruntime-web@${version}/`), "raise the version in modelFiles.js with the package");
  assert.equal(MODEL_FILES.engine.sha256, createHash("sha256").update(engine).digest("hex"));
  assert.equal(MODEL_FILES.engine.bytes, engine.length);
});
