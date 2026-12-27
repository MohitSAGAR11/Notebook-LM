import { SEARCH_MODEL } from "../../../backend/src/shared/searchModel.js";

/** Words given to the model at once: four of its longest passages. More only takes more memory. */
export const BATCH_TOKENS = 4 * SEARCH_MODEL.maxTokens;

/**
 * Passages of about the same length go together. Within a batch all are filled
 * up to the longest, and the model takes as long for the filling as for words.
 * @param {number[]} lengths of the passages, in tokens
 * @returns {number[][]} their indexes, longest first: if the device has too little memory, that shows at once
 */
export function toBatches(lengths) {
  const byLength = lengths.map((_, i) => i).sort((a, b) => lengths[b] - lengths[a]);
  return byLength.reduce((batches, i) => {
    const batch = batches.at(-1);
    if (batch && (batch.length + 1) * lengths[batch[0]] <= BATCH_TOKENS) batch.push(i);
    else batches.push([i]);
    return batches;
  }, []);
}

/**
 * The vector of each passage in a batch: the average of its words' vectors,
 * brought to the length one. The server does the same.
 * @param {Float32Array} words all vectors of the batch, passage after passage
 * @param {{ counts: number[], width: number, size: number }} shape tokens in each passage, places for tokens, numbers in a vector
 */
export function averages(words, { counts, width, size }) {
  return counts.map((count, row) => {
    const sum = new Float32Array(size);
    for (let at = row * width * size, end = at + count * size; at < end; at += size) {
      for (let k = 0; k < size; k += 1) sum[k] += words[at + k];
    }
    const length = Math.hypot(...sum);
    return sum.map((value) => value / length);
  });
}
