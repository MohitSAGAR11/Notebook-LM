import { DEFAULT_MIN_RERANK_SCORE } from "../../src/answer/answerQuestion.js";
import { passagesForModel } from "../../src/answer/contextSize.js";
import { principalsForEmail } from "../../src/auth/principals.js";
import { searchChunks } from "../../src/search/searchChunks.js";
import { createV1Search } from "../v1/search.js";
import { visibleDocs } from "./leak.js";
import { scoreQuestion, summariseRetrieval, round } from "./metrics.js";
import { distribution, ratesAt, recommendThreshold } from "./threshold.js";

const SCORE_DECIMALS = 3;
const FAIRNESS =
  "Every version searches only the documents the asker may see. Questions and documents are from the invented demo company. Search times are from the machine that ran it.";

export const LABELS = {
  v1: `v1 retrieval, without its LLM query expansion and reranking: v1's own chunker, the same embedding model, cosine top 5 across all documents (v1 searched one document at a time). ${FAIRNESS}`,
  v2: `v2 retrieval: vector and full-text search merged by rank, then a local reranker, top 5, no LLM. ${FAIRNESS}`,
  "v2-small": `v2 retrieval as the free server runs it: vector and full-text search merged by rank, without the reranker, which needs more CPU than that server has. Instead the language model is given 12 passages, not 5. No LLM. ${FAIRNESS} They are not from the free server.`,
};

export const isAnswerable = (question) => question.expect.length > 0;

/**
 * @typedef {(question: object, persona: object) => Promise<{ passages: { doc: string, text: string }[], topScore: number | null }>} Search
 * @returns {Promise<Search>}
 */
export async function createSearch(version, ctx, corpus) {
  if (version === "v1") return v1Search(ctx, corpus);
  return v2Search({ ...ctx, config: Object.freeze({ ...ctx.config, rerankEnabled: version === "v2" }) });
}

async function v1Search(ctx, corpus) {
  const search = await createV1Search({ corpus, embedder: ctx.embedder });
  return async ({ question }, persona) => ({
    passages: await search({ question, visible: visibleDocs(corpus, persona) }),
    topScore: null, // cosine similarity is not comparable with v2's rerank score
  });
}

async function v2Search(ctx) {
  const { rows } = await ctx.db.query("select id, external_id from documents");
  const docById = new Map(rows.map((row) => [row.id, row.external_id]));
  return async ({ question }, persona) => {
    const principals = await principalsForEmail(ctx, persona.email);
    const { passages } = await searchChunks(ctx, { principals, query: question, limit: passagesForModel(ctx.config) });
    // Search keeps working when the reranker fails. A measurement must not:
    // it would report something else under this label.
    if (ctx.config.rerankEnabled && passages.some((p) => p.rerankScore === null)) {
      throw new Error("The reranker failed, so this run would not measure v2. Nothing was written.");
    }
    return {
      passages: passages.map((p) => ({ doc: docById.get(p.documentId), text: p.text })),
      topScore: passages[0]?.rerankScore ?? null,
    };
  };
}

/** Ask every question as the persona it is written for. */
export async function runRetrieval({ questions, personas, search }) {
  const personaByKey = new Map(personas.map((p) => [p.key, p]));
  await search(questions[0], personaByKey.get(questions[0].askAs)); // loads the models, so nobody's latency includes it
  const rows = [];
  for (const question of questions) {
    const startedAt = performance.now();
    const { passages, topScore } = await search(question, personaByKey.get(question.askAs));
    const latencyMs = performance.now() - startedAt;
    const answerable = isAnswerable(question);
    rows.push({
      id: question.id,
      type: question.type,
      askAs: question.askAs,
      isAnswerable: answerable,
      ...(answerable ? scoreQuestion(question, passages) : {}),
      found: passages.map((p) => p.doc),
      topScore: topScore === null ? null : round(topScore, SCORE_DECIMALS),
      latencyMs,
    });
  }
  return rows;
}

/** @param {"v1" | "v2" | "v2-small"} version only v2 has rerank scores to choose a refusal limit from */
export function retrievalMetrics(version, rows) {
  const metrics = summariseRetrieval(rows);
  if (version !== "v2") return metrics;
  const scores = (wanted) => rows.filter((row) => row.isAnswerable === wanted).map((row) => row.topScore);
  const topScores = { answerable: scores(true), unanswerable: scores(false) };
  return {
    ...metrics,
    refusal: {
      note: "Top rerank score per question. The threshold was chosen on these same questions, so its rates are optimistic.",
      answerable: distribution(topScores.answerable.filter(Number.isFinite)),
      unanswerable: distribution(topScores.unanswerable.filter(Number.isFinite)),
      inUse: ratesAt(DEFAULT_MIN_RERANK_SCORE, topScores),
      ...recommendThreshold(topScores),
    },
  };
}

/** Latency is left out per question, so two identical runs give the same file. */
export const toPerQuestion = (rows) => rows.map(({ latencyMs, ...row }) => row);
