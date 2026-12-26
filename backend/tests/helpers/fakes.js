import { loadConfig } from "../../src/config.js";

const DIMENSIONS = 384;

function hash(word) {
  let h = 2166136261;
  for (const ch of word) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return h >>> 0;
}

const words = (text) => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** Deterministic bag-of-words embedding: shared words mean similar vectors. */
export function fakeEmbed(text) {
  const vector = new Array(DIMENSIONS).fill(0);
  for (const word of words(text)) vector[hash(word) % DIMENSIONS] += 1;
  const norm = Math.hypot(...vector);
  if (norm === 0) return vector.map((_, i) => (i === 0 ? 1 : 0));
  return vector.map((v) => v / norm);
}

export function createFakeEmbedder() {
  const calls = { texts: 0, queries: 0 };
  return {
    calls,
    embedQuery: async (text) => {
      calls.queries += 1;
      return fakeEmbed(text);
    },
    embedTexts: async (texts) => {
      calls.texts += texts.length;
      return texts.map(fakeEmbed);
    },
    warmUp: async () => {},
  };
}

/** Scores like the real cross-encoder's logits: about -10 (unrelated) to +8 (answers it). */
export function createFakeReranker() {
  return {
    score: async (query, texts) => {
      const wanted = new Set(words(query).filter((w) => w.length > 3));
      return texts.map((text) => {
        const have = new Set(words(text));
        const hits = [...wanted].filter((w) => have.has(w)).length;
        return wanted.size === 0 ? -10 : -10 + 18 * (hits / wanted.size);
      });
    },
    warmUp: async () => {},
  };
}

/**
 * An LLM that replies from a script and records what it was asked.
 * @param {Array<string | Error | ((request: object) => string)>} replies used in order; the last one repeats
 */
export function createFakeLlm(replies = ["The answer is in the passage [1]."]) {
  const requests = [];
  return {
    requests,
    isConfigured: () => true,
    complete: async (request) => {
      const reply = replies[Math.min(requests.length, replies.length - 1)];
      requests.push(request);
      if (reply instanceof Error) throw reply;
      const text = typeof reply === "function" ? reply(request) : reply;
      return { text, provider: "fake", model: "fake-model" };
    },
  };
}

/** @param {Record<string, string>} [env] */
export const testConfig = (env = {}) =>
  loadConfig({
    NODE_ENV: "test",
    SESSION_SECRET: "test-session-secret-that-is-long-enough",
    ENCRYPTION_KEY: "test-encryption-key-that-is-long-enough",
    SYNC_INTERVAL_MINUTES: "0",
    RERANK_ENABLED: "true", // otherwise it depends on this machine's CPUs
    ...env,
  });

/** A complete ctx with fakes; override any part. */
export const testCtx = (overrides = {}) => ({
  config: testConfig(),
  embedder: createFakeEmbedder(),
  reranker: createFakeReranker(),
  llm: createFakeLlm(),
  now: () => new Date(),
  ...overrides,
});
