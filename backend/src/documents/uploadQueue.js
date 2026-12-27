import { HttpError } from "../lib/errors.js";

const busy = () =>
  new HttpError(429, "The server is still reading other people's files. Try again in a minute.", { code: "upload_busy" });

/**
 * Lets one upload run at a time for the whole server, and a few wait their
 * turn. Anyone with a Google account can sign in, so a limit per person doesn't
 * bound the memory and processor time that many people together can take.
 * Tracked in memory, which is right for a single server.
 * @param {{ maxWaiting: number, maxWaitMs: number }} limits
 */
export function createUploadQueue({ maxWaiting, maxWaitMs }) {
  let isBusy = false;
  let waiting = [];

  /**
   * @param {AbortSignal} signal gives up the place when the person leaves. Node
   *   notices that at once for a small file only; with a big one half sent, the
   *   place stays taken until its turn or `maxWaitMs`
   */
  function takeTurn(signal) {
    if (!isBusy) {
      isBusy = true;
      return Promise.resolve();
    }
    if (waiting.length >= maxWaiting) throw busy();
    return new Promise((resolve, reject) => {
      const leave = () => {
        waiting = waiting.filter((start) => start !== begin);
        clearTimeout(timer);
        reject(busy());
      };
      const timer = setTimeout(leave, maxWaitMs);
      const begin = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", leave);
        resolve();
      };
      signal.addEventListener("abort", leave, { once: true });
      waiting = [...waiting, begin];
    });
  }

  function endTurn() {
    const [next, ...rest] = waiting;
    waiting = rest;
    if (next) next(); // still busy: the turn passes straight on
    else isBusy = false;
  }

  return async (signal, work) => {
    await takeTurn(signal);
    try {
      return await work();
    } finally {
      endTurn();
    }
  };
}
