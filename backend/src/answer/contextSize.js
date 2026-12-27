/**
 * How many passages the model is given.
 *
 * The reranker puts the right passage in the first five. Without it, on a small
 * server, the order is rougher, so the model gets more to choose from: with 15
 * the right passage is among them as often as with reranking (eval/results/).
 */
export const BEST_PASSAGES = 5; // also how many are shown when there is no written answer
const UNRANKED_PASSAGES = 15;

export const passagesForModel = (config) => (config.rerankEnabled ? BEST_PASSAGES : UNRANKED_PASSAGES);
