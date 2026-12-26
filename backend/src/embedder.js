/**
 * Runs sentence-transformers/all-MiniLM-L6-v2 locally with transformers.js
 * (quantized ONNX): 384-dim, mean-pooled, normalized vectors, no API key.
 * The model (~23 MB) downloads from the Hugging Face Hub on first use.
 */
export const EMBEDDING_MODEL = "sentence-transformers/all-MiniLM-L6-v2";
export const EMBEDDING_DIMENSIONS = 384;
const ONNX_MODEL = "Xenova/all-MiniLM-L6-v2";
const BATCH_SIZE = 16; // bounds peak memory on a 512 MB server

/**
 * ONNX Runtime settings for a small server, shared with the reranker. No large
 * memory arenas, and one thread: by default it starts one per host core, and on
 * a tenth of a CPU they spin against each other (measured 5 times slower).
 */
export const SMALL_SESSION = Object.freeze({
  dtype: "q8",
  session_options: { enableCpuMemArena: false, intraOpNumThreads: 1, interOpNumThreads: 1 },
});

const clean = (text) => text.replace(/\s+/g, " ").trim();

// Imported on first use: loading the library costs seconds on a small server.
async function loadExtractor() {
  const { pipeline } = await import("@huggingface/transformers");
  return pipeline("feature-extraction", ONNX_MODEL, SMALL_SESSION);
}

/** @returns {{ embedQuery(text: string): Promise<number[]>, embedTexts(texts: string[]): Promise<number[][]>, warmUp(): Promise<void> }} */
export function createEmbedder() {
  let loading = null;
  const load = () => {
    loading ??= loadExtractor().catch((err) => {
      loading = null; // allow a retry on the next request
      throw new Error(`Could not load the embedding model: ${err.message}`, { cause: err });
    });
    return loading;
  };

  const embedTexts = async (texts) => {
    const extractor = await load();
    const vectors = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const batch = texts.slice(i, i + BATCH_SIZE).map(clean);
      const output = await extractor(batch, { pooling: "mean", normalize: true });
      vectors.push(...output.tolist());
    }
    return vectors;
  };

  return {
    embedTexts,
    embedQuery: async (text) => (await embedTexts([text]))[0],
    warmUp: async () => void (await load()),
  };
}
