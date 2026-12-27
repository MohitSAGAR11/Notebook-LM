// Large parts of the page are fetched when they are needed. After an update of
// the site, a page that is still open asks for parts that no longer exist.
export const notLoaded = (cause) =>
  new Error("Part of this page couldn't be loaded. Check your connection, then reload the page and try again.", { cause });

/** @template T @param {() => Promise<T>} load a dynamic import @returns {Promise<T>} */
export const loadPart = (load) =>
  load().catch((cause) => {
    throw notLoaded(cause);
  });
