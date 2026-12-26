import { chunkDocument } from "./chunker.js";

const TOP_K = 5;

/** v1 read a text file as it was, markup included. */
const plainText = (doc) =>
  doc.text ?? doc.sections.map(({ heading, text }) => [heading, text].filter(Boolean).join("\n\n")).join("\n\n");

const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0); // vectors are normalised

/**
 * v1's retrieval without the parts that need an LLM: its chunker, the same
 * embedding model and a cosine top 5. Pinecone is replaced by an exact search
 * in memory, which can only do better.
 * @param {{ corpus: { documents: object[] }, embedder: object }} deps
 * @returns {Promise<(request: { question: string, visible: Set<string> }) => Promise<{ doc: string, text: string }[]>>}
 */
export async function createV1Search({ corpus, embedder }) {
  const chunks = corpus.documents.flatMap((doc) =>
    chunkDocument(plainText(doc), doc.id).map(({ text }) => ({ doc: doc.id, text })),
  );
  const vectors = await embedder.embedTexts(chunks.map((chunk) => chunk.text));
  return async ({ question, visible }) => {
    const wanted = await embedder.embedQuery(question);
    return chunks
      .map((chunk, i) => ({ ...chunk, score: dot(wanted, vectors[i]) }))
      .filter((chunk) => visible.has(chunk.doc))
      .sort((a, b) => b.score - a.score)
      .slice(0, TOP_K);
  };
}
