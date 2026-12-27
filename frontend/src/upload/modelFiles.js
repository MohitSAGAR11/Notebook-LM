import { SEARCH_MODEL } from "../../../backend/src/shared/searchModel.js";

const HUB = `https://huggingface.co/${SEARCH_MODEL.name}/resolve/${SEARCH_MODEL.revision}`;
const ENGINE_VERSION = "1.31.1"; // of the package onnxruntime-web; a test compares the two
const STORE = "search-model";

/**
 * The search model and the engine that runs it, from the public places they are
 * published at: some hundred visitors would use up this site's own free hosting.
 * The fingerprints are of the files this site was tested with, so it doesn't
 * matter who hands them over.
 * @type {Record<string, ModelFile>}
 * @typedef {{ url: string, bytes: number, sha256: string }} ModelFile
 */
export const MODEL_FILES = Object.freeze({
  model: {
    url: `${HUB}/onnx/model_quantized.onnx`,
    bytes: 22_972_370,
    sha256: "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1",
  },
  tokenizer: {
    url: `${HUB}/tokenizer.json`,
    bytes: 711_661,
    sha256: "da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0",
  },
  tokenizerConfig: {
    url: `${HUB}/tokenizer_config.json`,
    bytes: 366,
    sha256: "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3",
  },
  engine: {
    url: `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ENGINE_VERSION}/dist/ort-wasm-simd-threaded.wasm`,
    bytes: 14_848_852,
    sha256: "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d",
  },
});

const notLoaded = (cause) =>
  new Error("The search model couldn't be loaded. Check your connection and try again.", { cause });

/**
 * All files, from the browser's own store after the first time.
 * @param {{ onProgress?: (fraction: number) => void, files?: Record<string, ModelFile>, fetchImpl?: typeof fetch, caches?: CacheStorage }} [options]
 * @returns {Promise<Record<string, Uint8Array<ArrayBuffer>>>}
 */
export async function loadModelFiles({ onProgress = () => {}, files = MODEL_FILES, fetchImpl = fetch, caches = globalThis.caches } = {}) {
  const total = Object.values(files).reduce((sum, { bytes }) => sum + bytes, 0);
  let loaded = 0;
  const onBytes = (count) => {
    loaded += count;
    onProgress(loaded / total);
  };
  const store = await openStore(caches);
  const entries = Object.entries(files).map(async ([name, file]) => [name, await loadFile(file, { store, fetchImpl, onBytes })]);
  return Object.fromEntries(await Promise.all(entries));
}

/** Some private windows have no store. The files are then fetched every time. */
async function openStore(caches) {
  try {
    return await caches.open(STORE);
  } catch {
    return null;
  }
}

async function loadFile(file, { store, fetchImpl, onBytes }) {
  const kept = await fromStore(file, store);
  if (kept) {
    onBytes(file.bytes);
    return kept;
  }
  const bytes = await download(file, fetchImpl, onBytes).catch((cause) => {
    throw notLoaded(cause);
  });
  if (!(await isGenuine(bytes, file))) throw notLoaded();
  await store?.put(file.url, new Response(bytes)).catch(() => {}); // no room: it is fetched again next time
  return bytes;
}

async function fromStore(file, store) {
  const response = await store?.match(file.url);
  if (!response) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (await isGenuine(bytes, file)) return bytes;
  await store.delete(file.url);
  return null;
}

async function download({ url, bytes: expected }, fetchImpl, onBytes) {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  const all = new Uint8Array(expected);
  let size = 0;
  for (const reader = response.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) return all.subarray(0, size);
    all.set(value, size); // throws when there is more than expected
    size += value.length;
    onBytes(value.length);
  }
}

async function isGenuine(bytes, { sha256 }) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("") === sha256;
}
