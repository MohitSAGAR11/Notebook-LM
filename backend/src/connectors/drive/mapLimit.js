/**
 * Run `work` on every item, a few at a time. One failure doesn't stop the
 * others; the first error is thrown once all have finished.
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<R>} work
 * @returns {Promise<R[]>} in the order of `items`
 */
export async function mapLimit(items, limit, work) {
  const results = new Array(items.length);
  const errors = [];
  const queue = items.entries(); // shared, so each worker takes the next item
  const worker = async () => {
    for (const [index, item] of queue) {
      try {
        results[index] = await work(item);
      } catch (err) {
        errors.push(err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (errors.length > 0) throw errors[0];
  return results;
}
