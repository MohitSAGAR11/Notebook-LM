import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const CACHE_DIR = new URL("../.cache/llm/", import.meta.url);
const SPACING_MS = 4_000; // free tiers allow about 20 requests a minute
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Keeps every reply on disk under a hash of the request, so a run that stops at
 * a daily limit continues the next day without paying for anything twice.
 * @param {{ isConfigured(): boolean, complete(request: object): Promise<{ text: string, provider: string, model: string }> }} llm
 * @param {{ models: string[], dir?: URL, sleep?: (ms: number) => Promise<void> }} options `models` that may answer: part of the key
 */
export function createCachedLlm(llm, { models, dir = CACHE_DIR, sleep = wait }) {
  let lastFailure = null;
  let hasCalled = false;

  async function ask(request) {
    if (hasCalled) await sleep(SPACING_MS);
    hasCalled = true;
    try {
      const reply = await llm.complete(request);
      lastFailure = null;
      return reply;
    } catch (err) {
      lastFailure = err;
      throw err;
    }
  }

  return {
    isConfigured: () => llm.isConfigured(),
    /** The error of the last request, or null when it worked. */
    failure: () => lastFailure,
    async complete(request) {
      const url = new URL(`${requestKey(request, models)}.json`, dir);
      const known = await readReply(url);
      if (known) return known;
      const reply = await ask(request);
      await mkdir(dir, { recursive: true });
      await writeFile(url, JSON.stringify(reply));
      return reply;
    },
  };
}

const requestKey = ({ messages, maxTokens, temperature }, models) =>
  createHash("sha256").update(JSON.stringify([models, messages, maxTokens, temperature])).digest("hex");

async function readReply(url) {
  try {
    return JSON.parse(await readFile(url, "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") console.warn(`[eval] ignoring an unreadable cached reply: ${err.message}`);
    return null;
  }
}
