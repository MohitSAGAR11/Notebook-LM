import { randomUUID } from "node:crypto";
import { assertPrincipals, isVisitor as isVisitorTo } from "../auth/principals.js";
import { conflictsForDocuments } from "../conflicts/read.js";
import { suggestionsFor } from "../demo/suggestions.js";
import { VISITOR_SHARE_USED } from "../llm/gateway.js";
import { searchChunks } from "../search/searchChunks.js";
import { resolveCitations, toCitation } from "./citations.js";
import { BEST_PASSAGES, passagesForModel } from "./contextSize.js";
import { dependsOnHistory, rewriteQuestion } from "./followUp.js";
import { preparedKey, readPrepared, savePrepared } from "./prepared.js";
import { buildAnswerMessages, isNoAnswer } from "./prompt.js";
import { logQuery } from "./queryLog.js";
import { createTracker } from "./tracker.js";

/**
 * Below this the best passage is off-topic, so refuse without spending an LLM call.
 * Raw cross-encoder logit; override with MIN_RERANK_SCORE. Set where the eval set
 * refuses no answerable question (the lowest scores -9.04) and still 2 of the 10
 * unanswerable ones: wrongly refusing costs more than one call, and the model
 * still declines when the passages don't answer.
 */
export const DEFAULT_MIN_RERANK_SCORE = -9.5;

const ANSWER_MAX_TOKENS = 1024;
const ANSWER_TEMPERATURE = 0.1;
const MAX_EARLIER_QUESTIONS = 2;

// One wording for every refusal, so it never hints that a hidden document exists.
export const REFUSAL = "I couldn't find an answer to that in the documents you can see.";
export const PASSAGES_ONLY = "I can't write an answer right now because no language model is available. These are the closest passages I found.";
export const VISITORS_USED_UP =
  "Visitors have used up today's written answers, so I can't write one. These are the closest passages I found. In the demo, the suggested questions may still have a prepared answer.";

const DEFAULT_DEPS = { searchChunks, conflictsForDocuments, suggestionsFor };

/**
 * Answer from the documents this person may see, and from nothing else.
 * @param {object} ctx see docs/ARCHITECTURE.md
 * @param {{ user: object, principals: string[], question: string, history?: { role: "user" | "assistant", content: string }[], maxPassages?: number }} input
 *   maxPassages: the most passages the model may be given
 * @param {Partial<typeof DEFAULT_DEPS>} [deps] replaced in tests
 * @returns {Promise<object>} the contract's ChatResponse
 */
export async function answerQuestion(ctx, { user, principals, question, history = [], maxPassages = passagesForModel(ctx.config) }, deps = {}) {
  assertPrincipals(principals);
  const services = { ...DEFAULT_DEPS, ...deps };
  const tracker = createTracker();
  const id = randomUUID();
  // What a guest asks about their own file is nobody else's business, and not a gap in anyone's documents.
  const log = async (entry) => user.isGuest || logQuery(ctx, { id, user, question, ...tracker.snapshot(), ...entry });
  try {
    const result = await preparedOrFresh(ctx, { user, principals, question, history, maxPassages }, services, tracker);
    const documentIds = [...new Set(result.citations.map((citation) => citation.documentId))];
    const conflicts = await conflictNotices(ctx, { principals, documentIds }, services);
    await log({ outcome: result.status, rewritten: result.rewritten, topScore: result.topScore, citedDocumentIds: documentIds });
    return toResponse({ id, result, conflicts, cost: tracker.snapshot() });
  } catch (err) {
    await log({ outcome: "error" });
    throw err;
  }
}

async function preparedOrFresh(ctx, asked, services, tracker) {
  const key = await preparedKey(ctx, asked, services.suggestionsFor);
  if (!key) return answerFresh(ctx, asked, services, tracker);

  const saved = await readPrepared(ctx, key);
  if (saved) return { ...saved, isPrepared: true };

  // The conversation is left out, so a visitor can't shape an answer that others will be served.
  const result = await answerFresh(ctx, { ...asked, history: [] }, services, tracker);
  // Access or content may have changed while the model was writing.
  const isCurrent = result.status === "answered" && (await preparedKey(ctx, asked, services.suggestionsFor)) === key;
  if (isCurrent) await savePrepared(ctx, key, result);
  return result;
}

async function answerFresh(ctx, { user, principals, question, history, maxPassages }, services, tracker) {
  // Only the demo's documents are invented. Anyone else's go to private models alone.
  // The evaluation reads as a demo person too, but without being a visitor.
  const reader = { isVisitor: isVisitorTo(ctx.config, user), isPrivate: !(user.isDemo || user.personaKey) };
  const isFollowUp = dependsOnHistory(question, history);
  const rewritten = isFollowUp ? await tryRewrite(ctx, { question, history, ...reader }, tracker) : null;
  const query = rewritten ?? question;
  const { passages, candidates, timings } = await services.searchChunks(ctx, { principals, query, limit: maxPassages });
  tracker.addSearch(timings);

  const topScore = bestRerankScore(passages);
  const found = { rewritten, topScore, model: null };
  if (passages.length === 0 || isOffTopic(ctx.config, topScore)) {
    return { ...found, ...refusal, candidates: toTrace(candidates, []) };
  }

  const earlierQuestions = isFollowUp ? questionsIn(history) : [];
  const messages = buildAnswerMessages({ question, rewritten, earlierQuestions, passages });
  const { reply, notice } = await tryGenerate(ctx, { messages, ...reader }, tracker);
  if (reply) return { ...found, model: reply.model, ...readReply(reply.text, passages), candidates: toTrace(candidates, passages) };
  const best = passages.slice(0, BEST_PASSAGES);
  return { ...found, ...passagesOnly(best, notice), candidates: toTrace(candidates, best) };
}

const refusal = Object.freeze({ status: "refused", answer: REFUSAL, citations: [] });

const passagesOnly = (passages, notice) => ({ status: "passages", answer: notice, citations: passages.map(toCitation) });

function readReply(text, passages) {
  if (isNoAnswer(text)) return refusal;
  const { answer, cited } = resolveCitations(text, passages);
  if (cited.length > 0) return { status: "answered", answer, citations: cited.map(toCitation) };
  console.warn("[answer] the reply cited no passage we sent, so it was not shown");
  return refusal;
}

function bestRerankScore(passages) {
  const scores = passages.map((passage) => passage.rerankScore).filter(Number.isFinite);
  return scores.length > 0 ? Math.max(...scores) : null;
}

/** Without a rerank score there is nothing to judge by, so the model decides. */
const isOffTopic = (config, topScore) => topScore !== null && topScore < (config.minRerankScore ?? DEFAULT_MIN_RERANK_SCORE);

const questionsIn = (history) =>
  history
    .filter((turn) => turn.role === "user")
    .slice(-MAX_EARLIER_QUESTIONS)
    .map((turn) => turn.content);

async function tryRewrite(ctx, input, tracker) {
  if (!ctx.llm.isConfigured()) return null;
  try {
    return await tracker.llmCall("rewriteMs", () => rewriteQuestion(ctx, input));
  } catch (err) {
    console.warn(`[answer] searching with the original question, rewriting failed: ${err.message}`);
    return null;
  }
}

/** @returns {Promise<{ reply?: { text: string, model: string }, notice?: string }>} the notice says why there is no reply */
async function tryGenerate(ctx, { messages, ...reader }, tracker) {
  if (!ctx.llm.isConfigured()) return { notice: PASSAGES_ONLY };
  try {
    const request = { messages, maxTokens: ANSWER_MAX_TOKENS, temperature: ANSWER_TEMPERATURE, purpose: "answer", ...reader };
    return { reply: await tracker.llmCall("generateMs", () => ctx.llm.complete(request)) };
  } catch (err) {
    console.warn(`[answer] showing passages instead of an answer: ${err.message}`);
    return { notice: err.code === VISITOR_SHARE_USED ? VISITORS_USED_UP : PASSAGES_ONLY };
  }
}

async function conflictNotices(ctx, { principals, documentIds }, { conflictsForDocuments: findConflicts }) {
  if (documentIds.length === 0) return [];
  try {
    return await findConflicts(ctx, { principals, documentIds });
  } catch (err) {
    console.error(`[answer] could not look up conflicts: ${err.message}`);
    return [];
  }
}

/** `isUsed`: the passage was given to the model, or shown when there was none. */
function toTrace(candidates, passages) {
  const used = new Set(passages.map((passage) => passage.chunkId));
  return candidates.map(({ chunkId, title, heading, vectorRank, textRank, rrfScore, rerankScore }) => ({
    chunkId,
    title,
    heading: heading ?? null,
    vectorRank,
    textRank,
    rrfScore,
    rerankScore,
    isUsed: used.has(chunkId),
  }));
}

function toResponse({ id, result, conflicts, cost }) {
  const { status, answer, citations, rewritten, model, candidates, isPrepared = false } = result;
  return { id, status, answer, citations, conflicts, trace: { rewritten, ...cost, model, isPrepared, candidates } };
}
