/**
 * Retrieval metrics. Answers are labelled by document + quote, not by chunk
 * number, so the same labels score any chunker.
 */
export const TOP_K = 5;

/** Share of the quote that must survive when a chunk boundary cuts it. */
export const MIN_CUT_QUOTE_SHARE = 0.6;

const RATE_DECIMALS = 4;

export const round = (value, decimals = RATE_DECIMALS) =>
  value === null ? null : Number(value.toFixed(decimals));

export const mean = (values) => (values.length === 0 ? null : values.reduce((sum, v) => sum + v, 0) / values.length);

// v1's splitter drops the ". " it splits on, so punctuation at the end of a
// word is ignored. Otherwise v1 would lose hits for a full stop.
const toWords = (text) =>
  text
    .split(/\s+/)
    .map((word) => word.replace(/[.,;:!?]+$/, ""))
    .filter(Boolean);

const startsAt = (haystack, needle, at) => needle.every((word, i) => haystack[at + i] === word);

/**
 * True when the passage holds the whole quote (whitespace and end-of-word
 * punctuation aside), or when a chunk boundary cuts the quote and most of it is
 * on this side: the passage ends with the quote's start, or starts with its end.
 * @param {string} passage @param {string} quote
 */
export function containsQuote(passage, quote) {
  const wanted = toWords(quote);
  if (wanted.length === 0) throw new Error("A label has an empty quote.");
  const have = toWords(passage);
  for (let at = 0; at + wanted.length <= have.length; at += 1) {
    if (startsAt(have, wanted, at)) return true;
  }
  const shortest = Math.ceil(wanted.length * MIN_CUT_QUOTE_SHARE);
  for (let size = Math.min(wanted.length - 1, have.length); size >= shortest; size -= 1) {
    if (startsAt(have, wanted.slice(0, size), have.length - size)) return true;
    if (startsAt(have, wanted.slice(-size), 0)) return true;
  }
  return false;
}

/**
 * @param {{ expect: { doc: string, quote: string }[] }} question
 * @param {{ doc: string, text: string }[]} passages best first
 */
export function scoreQuestion(question, passages) {
  const places = question.expect.map(({ doc, quote }) => {
    const index = passages.findIndex((p) => p.doc === doc && containsQuote(p.text, quote));
    return index === -1 ? null : index + 1;
  });
  const ranks = places.map((place) => (place !== null && place <= TOP_K ? place : null));
  const found = ranks.filter((rank) => rank !== null);
  return {
    given: passages.length,
    isGivenAny: places.some((place) => place !== null),
    isGivenAll: places.every((place) => place !== null),
    ranks,
    hitAny: found.length > 0,
    hitAll: found.length === ranks.length,
    reciprocalRank: found.length > 0 ? 1 / Math.min(...found) : 0,
  };
}

/** Nearest-rank percentile, or null for an empty list. @param {number[]} values @param {number} p 0 to 1 */
export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

const rates = (rows) => ({
  questions: rows.length,
  hitRate5: round(mean(rows.map((r) => (r.hitAny ? 1 : 0)))),
  hitRate5All: round(mean(rows.map((r) => (r.hitAll ? 1 : 0)))),
  mrr: round(mean(rows.map((r) => r.reciprocalRank))),
  givenRate: round(mean(rows.map((r) => (r.isGivenAny ? 1 : 0)))),
  givenRateAll: round(mean(rows.map((r) => (r.isGivenAll ? 1 : 0)))),
});

/**
 * `hitRate5`: at least one expected passage in the top 5. `hitRate5All`: every
 * expected passage. They differ only for questions with several sources.
 * `givenRate` and `givenRateAll` are the same for everything the model would be
 * given (`passagesGiven`), which is more than five when there is no reranker.
 * @param {Array<object>} rows one per question
 */
export function summariseRetrieval(rows) {
  const answerable = rows.filter((row) => row.isAnswerable);
  const types = [...new Set(answerable.map((row) => row.type))].sort();
  const latencies = rows.map((row) => row.latencyMs);
  return {
    ...rates(answerable),
    unanswerableQuestions: rows.length - answerable.length,
    passagesGiven: Math.max(...answerable.map((row) => row.given)),
    latencyMsP50: round(percentile(latencies, 0.5), 1),
    latencyMsP95: round(percentile(latencies, 0.95), 1),
    byType: Object.fromEntries(types.map((type) => [type, rates(answerable.filter((row) => row.type === type))])),
  };
}
