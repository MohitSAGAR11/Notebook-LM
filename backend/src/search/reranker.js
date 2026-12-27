/**
 * Scores question and passage pairs with a local cross-encoder, which reads
 * both together and so orders results better than comparing embeddings.
 * The model (~23 MB) downloads from the Hugging Face Hub on first use.
 */
import { SMALL_SESSION } from "../embedder.js";

export const RERANKER_MODEL = "Xenova/ms-marco-MiniLM-L-6-v2";
const BATCH_SIZE = 8; // bounds peak memory on a 512 MB server
const LOAD_ATTEMPTS = 2; // a first load straight after the download has failed once for no lasting reason

async function loadFromHub() {
  // Imported on first use: loading the library takes long enough to delay startup on a small server.
  const { AutoModelForSequenceClassification, AutoTokenizer } = await import("@huggingface/transformers");
  const [tokenizer, model] = await Promise.all([
    AutoTokenizer.from_pretrained(RERANKER_MODEL),
    AutoModelForSequenceClassification.from_pretrained(RERANKER_MODEL, SMALL_SESSION),
  ]);
  return async (query, texts) => {
    const inputs = tokenizer(texts.map(() => query), { text_pair: texts, padding: true, truncation: true });
    const { logits } = await model(inputs);
    return logits.tolist().map(([score]) => score);
  };
}

/**
 * @param {{ loadScorer?: () => Promise<(query: string, texts: string[]) => Promise<number[]>> }} [options] replaced in tests
 * @returns {{ score(query: string, texts: string[]): Promise<number[]>, warmUp(): Promise<void> }}
 *   scores are raw logits: about -11 for unrelated text to +10 for a direct answer
 */
export function createReranker({ loadScorer = loadFromHub } = {}) {
  let loading = null;
  const load = () => {
    loading ??= withRetry(loadScorer).catch((err) => {
      loading = null; // allow another try on the next question
      throw new Error(`Could not load the reranking model: ${err.message}`, { cause: err });
    });
    return loading;
  };

  return {
    async score(query, texts) {
      if (texts.length === 0) return [];
      const scoreBatch = await load();
      // A batch is padded to its longest text, so similar lengths together waste less work.
      const order = texts.map((_, i) => i).sort((a, b) => texts[a].length - texts[b].length);
      const scores = new Array(texts.length);
      for (let i = 0; i < order.length; i += BATCH_SIZE) {
        const batch = order.slice(i, i + BATCH_SIZE);
        const batchScores = await scoreBatch(query, batch.map((index) => texts[index]));
        batch.forEach((index, position) => (scores[index] = batchScores[position]));
      }
      return scores;
    },
    warmUp: async () => void (await load()),
  };
}

async function withRetry(load) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await load();
    } catch (err) {
      if (attempt >= LOAD_ATTEMPTS) throw err;
      console.warn(`[search] loading the reranking model failed, trying once more: ${err.message}`);
    }
  }
}
