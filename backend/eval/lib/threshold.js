import { percentile, round } from "./metrics.js";

/**
 * Below which rerank score should the brain say "I don't know"? The numbers
 * come from the same questions they are reported on, so treat them as a
 * starting point and not as a measured refusal rate.
 */
const SCORE_DECIMALS = 2;
const NO_PASSAGE = -Infinity;

export const distribution = (scores) => ({
  n: scores.length,
  min: round(percentile(scores, 0), SCORE_DECIMALS),
  p25: round(percentile(scores, 0.25), SCORE_DECIMALS),
  median: round(percentile(scores, 0.5), SCORE_DECIMALS),
  p75: round(percentile(scores, 0.75), SCORE_DECIMALS),
  max: round(percentile(scores, 1), SCORE_DECIMALS),
});

const shareBelow = (scores, threshold) => scores.filter((s) => (s ?? NO_PASSAGE) < threshold).length / scores.length;

/**
 * What a threshold would refuse.
 * @param {{ answerable: (number | null)[], unanswerable: (number | null)[] }} topScores null when nothing was found
 */
export function ratesAt(threshold, { answerable, unanswerable }) {
  return {
    threshold: round(threshold, SCORE_DECIMALS),
    answerableRefused: round(shareBelow(answerable, threshold)),
    unanswerableRefused: round(shareBelow(unanswerable, threshold)),
  };
}

/**
 * `recommended` is the strictest threshold that refuses no answerable question.
 * What it lets through still meets the model's own "I don't know", while a
 * question refused here gets no second chance. `bestBalance` has the largest gap
 * between the two refusal rates (the lowest on a tie), for comparison.
 * @returns {{ recommended: object | null, bestBalance: object } | null} null unless there are questions of both kinds
 */
export function recommendThreshold(topScores) {
  const { answerable, unanswerable } = topScores;
  if (answerable.length === 0 || unanswerable.length === 0) return null;
  const options = cutPoints([...answerable, ...unanswerable]).map((threshold) => ratesAt(threshold, topScores));
  const gain = (o) => o.unanswerableRefused - o.answerableRefused;
  return {
    recommended: options.filter((o) => o.answerableRefused === 0).at(-1) ?? null,
    bestBalance: options.reduce((top, option) => (gain(option) > gain(top) ? option : top)),
  };
}

/** Halfway between neighbouring scores, so a tiny change in a score flips nothing. */
function cutPoints(scores) {
  const sorted = [...new Set(scores.filter(Number.isFinite))].sort((a, b) => a - b);
  return [sorted[0], ...sorted.slice(1).map((score, i) => (score + sorted[i]) / 2)];
}
