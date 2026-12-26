import { HttpError } from "../lib/errors.js";

/**
 * Lets each person run one upload at a time. Without it, parallel uploads could
 * all pass the file limit together, and hold many files in memory at once.
 * Tracked in memory, which is right for a single server.
 */
export function createOneAtATime() {
  const busy = new Set();
  return async (key, work) => {
    if (busy.has(key)) {
      throw new HttpError(429, "Your last upload is still being read. Wait for it to finish.", { code: "upload_busy" });
    }
    busy.add(key);
    try {
      return await work();
    } finally {
      busy.delete(key);
    }
  };
}
