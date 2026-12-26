import { assertPrincipals } from "../auth/principals.js";
import { badRequest } from "../lib/errors.js";
import { hybridQuery } from "./hybridQuery.js";
import { shareSlots } from "./shareSlots.js";

const DEFAULT_LIMIT = 5;
const DEFAULT_CANDIDATES = 20; // passages the reranker reads; its cost grows with this

/**
 * The only way to read passages for a person. There is no unfiltered version:
 * a missing or empty list of principals throws.
 * @param {object} ctx
 * @param {{ principals: string[], query: string, limit?: number, candidates?: number }} request
 * @returns {Promise<{ passages: object[], candidates: object[], timings: { embedMs: number, searchMs: number, rerankMs: number } }>}
 *   `passages` and `candidates` hold the contract's `Passage`, best first
 */
export async function searchChunks(
  ctx,
  { principals, query, limit = DEFAULT_LIMIT, candidates: poolSize = DEFAULT_CANDIDATES },
) {
  assertPrincipals(principals);
  const question = toPlainText(query);

  const embed = await timed(() => ctx.embedder.embedQuery(question));
  const search = await timed(() => hybridQuery(ctx.db, { principals, question, vector: embed.value }));
  const pool = shareSlots(search.value, Math.max(limit, poolSize));
  const rerank = await timed(() => rerankPassages(ctx, question, pool));

  return {
    passages: shareSlots(rerank.value, limit),
    candidates: rerank.value,
    timings: { embedMs: embed.ms, searchMs: search.ms, rerankMs: rerank.ms },
  };
}

function toPlainText(query) {
  const text = typeof query === "string" ? query.replace(/\u0000/g, "").trim() : "";
  if (!text) throw badRequest("Type a question first.");
  return text;
}

async function timed(work) {
  const startedAt = performance.now();
  const value = await work();
  return { value, ms: Math.round(performance.now() - startedAt) };
}

/** Best first by the reranker, or the order given when it is off or fails. */
async function rerankPassages({ config, reranker }, question, passages) {
  if (!config.rerankEnabled || passages.length === 0) return passages;
  try {
    const scores = await reranker.score(question, passages.map(textToScore));
    if (scores.length !== passages.length || !scores.every(Number.isFinite)) {
      throw new Error(`expected ${passages.length} scores, got ${JSON.stringify(scores)}`);
    }
    return passages
      .map((passage, i) => ({ ...passage, rerankScore: scores[i] }))
      .sort((a, b) => b.rerankScore - a.rerankScore); // stable, so ties keep the fused order
  } catch (err) {
    console.warn(`[search] reranking failed, keeping the merged order: ${err.message}`);
    return passages;
  }
}

/** What the reranker reads: a passage alone often doesn't say what it is about. */
const textToScore = ({ title, heading, text }) =>
  [heading?.startsWith(title) ? null : title, heading, text].filter(Boolean).join("\n");
