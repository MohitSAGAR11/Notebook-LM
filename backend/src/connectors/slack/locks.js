/**
 * Runs work with the same key one after another, in this process. A sync and a
 * live event can touch the same channel; without this, an older reading could
 * be written after a newer one and give access back to someone who left.
 */
const tails = new Map();

/**
 * @template T
 * @param {string} key
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
export function withLock(key, work) {
  const previous = tails.get(key) ?? Promise.resolve();
  const result = previous.then(work);
  const tail = result.then(
    () => {},
    () => {}, // the caller of `result` handles the failure; the next in line still runs
  );
  tails.set(key, tail);
  tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return result;
}
