import { queryLogWritten } from "../../src/answer/queryLog.js";
import { loadConfig } from "../../src/config.js";
import { seedDemo } from "../../src/demo/seed.js";
import { createEmbedder } from "../../src/embedder.js";
import { createReranker } from "../../src/search/reranker.js";
import { createTestDb } from "../../tests/helpers/db.js";

/**
 * A throwaway database, seeded by the code that seeds the live demo. It is always a new
 * database (TEST_DATABASE_URL or in-memory PGlite), never DATABASE_URL, so an
 * evaluation can't touch production data.
 * `remembersScores` runs the models once per question and passage. It is for the
 * leak test, which asks everything many times, and would falsify search times.
 */
export async function createScratch(
  corpus,
  { llm = NO_LLM, embedder = createEmbedder(), reranker = createReranker(), remembersScores = false } = {},
) {
  const db = await createTestDb();
  // Reranking is decided here and in createSearch, never by how many CPUs this machine has.
  const config = Object.freeze({ ...loadConfig(), databaseUrl: undefined, demoMode: true, rerankEnabled: true });
  const ctx = {
    config,
    db,
    embedder: remembersScores ? rememberEmbeddings(embedder) : embedder,
    reranker: remembersScores ? rememberScores(reranker) : reranker,
    llm: typeof llm === "function" ? llm({ config, db }) : llm,
    now: () => new Date(),
  };
  try {
    // No sample conflicts: the conflict evaluation would count its own last result as findings.
    await seedDemo(ctx, { corpus, questions: [], foundConflicts: [] });
  } catch (err) {
    await db.close();
    throw err;
  }
  const close = async () => {
    await queryLogWritten();
    await db.close();
  };
  return { ctx, close };
}

const NO_LLM = Object.freeze({
  isConfigured: () => false,
  complete: async () => {
    throw new Error("This evaluation runs without an LLM.");
  },
});

const rememberEmbeddings = (embedder) => ({ ...embedder, embedQuery: remember((text) => embedder.embedQuery(text)) });

function rememberScores(reranker) {
  const known = new Map();
  return {
    ...reranker,
    async score(query, texts) {
      const key = (text) => `${query}\n\n${text}`;
      const missing = [...new Set(texts.filter((text) => !known.has(key(text))))];
      const scores = await reranker.score(query, missing);
      missing.forEach((text, i) => known.set(key(text), scores[i]));
      return texts.map((text) => known.get(key(text)));
    },
  };
}

function remember(compute) {
  const known = new Map();
  return (key) => {
    if (!known.has(key)) known.set(key, compute(key));
    return known.get(key);
  };
}
