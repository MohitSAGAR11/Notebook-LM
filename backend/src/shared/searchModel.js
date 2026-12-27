/** Numbers in the vector of one passage or question. */
export const VECTOR_LENGTH = 384;

/**
 * The model that turns text into vectors: sentence-transformers/all-MiniLM-L6-v2,
 * quantized, as ONNX. The server uses it for questions and short files, and the
 * visitor's browser for long ones. Vectors can only be compared when both use
 * exactly the same model, so the revision is fixed.
 */
export const SEARCH_MODEL = Object.freeze({
  name: "Xenova/all-MiniLM-L6-v2",
  revision: "751bff37182d3f1213fa05d7196b954e230abad9",
  maxTokens: 512, // it ignores the rest of a passage
});
