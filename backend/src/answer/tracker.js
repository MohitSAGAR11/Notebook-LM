const NO_TIME = Object.freeze({ rewriteMs: 0, embedMs: 0, searchMs: 0, rerankMs: 0, generateMs: 0 });
const SEARCH_STEPS = ["embedMs", "searchMs", "rerankMs"];

/** Collects what one question cost, also when it fails halfway. */
export function createTracker() {
  const startedAt = performance.now();
  let timings = NO_TIME;
  let llmCalls = 0;

  return {
    /** Time one model call and count it, whether it works or not. */
    async llmCall(step, work) {
      const callStartedAt = performance.now();
      llmCalls += 1;
      try {
        return await work();
      } finally {
        timings = { ...timings, [step]: Math.round(performance.now() - callStartedAt) };
      }
    },
    addSearch(searchTimings = {}) {
      const known = SEARCH_STEPS.filter((step) => Number.isFinite(searchTimings[step]));
      timings = { ...timings, ...Object.fromEntries(known.map((step) => [step, Math.round(searchTimings[step])])) };
    },
    snapshot: () => ({ llmCalls, timings: { ...timings, totalMs: Math.round(performance.now() - startedAt) } }),
  };
}
