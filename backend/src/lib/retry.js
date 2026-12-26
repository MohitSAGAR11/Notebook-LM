const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Repeat `work` until it returns true, pausing longer each time. The last pause
 * is used for every further try.
 * @param {() => Promise<boolean>} work
 * @param {{ delaysMs: number[], sleep?: (ms: number) => Promise<unknown> }} options
 */
export async function retryUntilDone(work, { delaysMs, sleep = wait }) {
  for (let failures = 0; !(await work()); failures += 1) {
    await sleep(delaysMs[Math.min(failures, delaysMs.length - 1)]);
  }
}
