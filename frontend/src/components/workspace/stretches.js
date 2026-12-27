// A long document comes in stretches of passages. `previous` and `next` are
// where the ones before and after start, or null at an end of the document.

/** @typedef {{ passages: { id: string, index: number }[], previous: number | null, next: number | null }} Stretch */

/** @param {Stretch} shown @param {Stretch} found @returns {Stretch} */
export const withEarlier = (shown, found) => ({
  passages: [...found.passages.filter(({ index }) => index < shown.passages[0].index), ...shown.passages],
  previous: found.previous,
  next: shown.next,
});

/** @param {Stretch} shown @param {Stretch} found @returns {Stretch} */
export const withLater = (shown, found) => ({
  passages: [...shown.passages, ...found.passages.filter(({ index }) => index > shown.passages.at(-1).index)],
  previous: shown.previous,
  next: found.next,
});
