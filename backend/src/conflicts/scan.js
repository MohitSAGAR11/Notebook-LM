import { confirmPair, refutePair } from "./judge.js";
import { findUnjudgedPairs } from "./pairs.js";
import { MIN_CONTRADICTION, screenPairs } from "./screen.js";
import { applyKnownConflicts, knownClaims, rememberUnrelated, saveCandidate, saveVerdict } from "./store.js";

const CALLS_PER_PAIR = 2; // confirm, then try to refute
const MAX_ERRORS = 3; // a spent quota fails every call, so stop early

/**
 * Look for documents that contradict each other. Meant for a nightly job.
 *
 * 1. SQL finds similar passages of different documents that nobody judged yet.
 * 2. A small local model keeps the ones that seem to contradict.
 * 3. An LLM confirms each one and a second prompt tries to refute it.
 *
 * What only passed step 2 is stored as `candidate`, never `confirmed`. A pair
 * the LLM could not judge (no key, no budget left, an error) has no verdict and
 * is picked up again by the next scan.
 *
 * @param {{ db: import("../db/client.js").Db, embedder: object, llm: object }} ctx
 * @param {{ nli: ReturnType<import("./nli.js").createNli>, maxLlmCalls?: number }} options
 */
export async function scanConflicts(ctx, { nli, maxLlmCalls = 20 }) {
  const restored = await applyKnownConflicts(ctx.db);
  const pairs = await findUnjudgedPairs(ctx.db);
  const screened = await screenPairs(ctx, nli, pairs);

  const isSuspect = (pair) => pair.contradiction >= MIN_CONTRADICTION;
  await rememberUnrelated(ctx.db, screened.filter((pair) => !isSuspect(pair)), nli.model);
  const suspects = dropRepeats(screened.filter(isSuspect), await knownClaims(ctx.db));
  for (const pair of suspects) await saveCandidate(ctx.db, pair);

  const judged = await judge(ctx, suspects, maxLlmCalls);
  return { pairs: pairs.length, suspects: suspects.length, restored, ...judged };
}

const claimKey = (sides) => JSON.stringify(sides.map(([documentId, claim]) => `${documentId} ${claim}`).sort());

/**
 * Overlapping passages repeat sentences. One disagreement should be one row and one LLM check.
 * The order decides who gets the LLM budget. Anyone may upload files, so those come last.
 */
function dropRepeats(suspects, known) {
  const owner = new Map(
    known.map((row) => [
      claimKey([[row.document_a, row.claim_a], [row.document_b, row.claim_b]]),
      `${row.chunk_a} ${row.chunk_b}`,
    ]),
  );
  const inOrder = [...suspects].sort(
    (x, y) => Number(x.involvesUpload) - Number(y.involvesUpload) || y.contradiction - x.contradiction,
  );
  return inOrder.filter((pair) => {
    const key = claimKey([[pair.a.documentId, pair.claimA], [pair.b.documentId, pair.claimB]]);
    const self = `${pair.a.chunkId} ${pair.b.chunkId}`;
    if (!owner.has(key)) owner.set(key, self);
    return owner.get(key) === self;
  });
}

async function judge({ db, llm }, suspects, maxLlmCalls) {
  const tally = { confirmed: 0, refuted: 0, unjudged: 0, llmCalls: 0, errors: [] };
  if (!llm.isConfigured()) return { ...tally, unjudged: suspects.length };
  const counted = {
    complete: (request) => {
      tally.llmCalls += 1;
      return llm.complete(request);
    },
  };

  const judged = new Set(); // a verdict covers every copy of its two passages
  for (const pair of suspects) {
    if (judged.has(pair.pairHash)) continue;
    const hasBudget = tally.llmCalls + CALLS_PER_PAIR <= maxLlmCalls && tally.errors.length < MAX_ERRORS;
    if (!hasBudget) {
      tally.unjudged += 1;
      continue;
    }
    try {
      const isConfirmed = await judgePair({ db, llm: counted }, pair);
      tally[isConfirmed ? "confirmed" : "refuted"] += 1;
      judged.add(pair.pairHash);
    } catch (err) {
      console.warn(`[conflicts] a pair stays unjudged: ${err.message}`);
      tally.errors.push(err.message);
      tally.unjudged += 1;
    }
  }
  return tally;
}

async function judgePair({ db, llm }, pair) {
  const claim = await confirmPair(llm, pair);
  if (!claim.contradicts) {
    await saveVerdict(db, pair, "unrelated", { by: "llm" });
    return false;
  }
  const { refuted, reason } = await refutePair(llm, pair, claim);
  if (refuted) {
    await saveVerdict(db, pair, "refuted", { by: "llm", reason });
    return false;
  }
  const { topic, summary, claimA, claimB, confidence } = claim;
  await saveVerdict(db, pair, "conflict", {
    hashA: pair.a.chunkHash,
    hashB: pair.b.chunkHash,
    documentA: pair.a.documentId, // the only two documents the model's words may be shown for
    documentB: pair.b.documentId,
    ...{ topic, summary, claimA, claimB, confidence },
  });
  return true;
}
