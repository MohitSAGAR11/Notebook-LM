import { splitSentences } from "./sentences.js";

/**
 * The local, free stage: which pairs of passages seem to contradict each other?
 * NLI models are trained on single sentences, so each passage is cut into
 * sentences and only the closest ones are compared.
 */
const SENTENCE_PAIRS = 3; // per pair of passages

// Both limits come from eval/lib/chooseConflictRule.js. The model calls
// unrelated sentences contradictions ("opens at 8" against "lunch is at noon"
// scores 0.99), so two sentences must be about the same thing first.
const MIN_SENTENCE_SIMILARITY = 0.5;
export const MIN_CONTRADICTION = 0.6;

const oneLine = (text) => text.replace(/\s+/g, " ");
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0); // vectors are normalised

/**
 * @param {{ embedder: { embedTexts(texts: string[]): Promise<number[][]> } }} ctx
 * @param {{ score: Function }} nli
 * @param {Awaited<ReturnType<import("./pairs.js").findUnjudgedPairs>>} pairs
 * @returns {Promise<Array<object>>} every pair, with `contradiction` (0 when nothing was comparable), `claimA`, `claimB`
 */
export async function screenPairs({ embedder }, nli, pairs) {
  const vectors = await embedSentences(embedder, pairs);
  const comparisons = pairs.flatMap((pair, index) =>
    closestSentences(pair, vectors).map((sentences) => ({ index, ...sentences })),
  );
  const scores = await scoreBothWays(nli, comparisons);
  return pairs.map((pair, index) => {
    const best = comparisons
      .map((c, i) => ({ ...c, contradiction: scores[i] }))
      .filter((c) => c.index === index)
      .reduce((top, c) => (top === null || c.contradiction > top.contradiction ? c : top), null);
    return { ...pair, contradiction: best?.contradiction ?? 0, claimA: best?.a ?? null, claimB: best?.b ?? null };
  });
}

async function embedSentences(embedder, pairs) {
  const unique = [...new Set(pairs.flatMap(({ a, b }) => [...splitSentences(a.text), ...splitSentences(b.text)]))];
  const embedded = await embedder.embedTexts(unique);
  return new Map(unique.map((sentence, i) => [sentence, embedded[i]]));
}

function closestSentences({ a, b }, vectors) {
  const right = splitSentences(b.text);
  return splitSentences(a.text)
    .flatMap((left) => right.map((other) => ({ a: left, b: other, similarity: dot(vectors.get(left), vectors.get(other)) })))
    .filter((s) => s.similarity >= MIN_SENTENCE_SIMILARITY && oneLine(s.a) !== oneLine(s.b))
    .sort((x, y) => y.similarity - x.similarity)
    .slice(0, SENTENCE_PAIRS);
}

/**
 * The mean of both directions: the model often sees a contradiction from one
 * side only. The second direction is skipped where it could not change the outcome.
 */
async function scoreBothWays(nli, comparisons) {
  const forward = await nli.score(comparisons.map((c) => ({ premise: oneLine(c.a), hypothesis: oneLine(c.b) })));
  const canReachLimit = ({ contradiction }) => (contradiction + 1) / 2 >= MIN_CONTRADICTION;
  const open = comparisons.map((c, i) => ({ ...c, i })).filter(({ i }) => canReachLimit(forward[i]));
  const backward = await nli.score(open.map((c) => ({ premise: oneLine(c.b), hypothesis: oneLine(c.a) })));
  const reverse = new Map(open.map(({ i }, at) => [i, backward[at].contradiction]));
  return forward.map(({ contradiction }, i) => (reverse.has(i) ? (contradiction + reverse.get(i)) / 2 : 0));
}
