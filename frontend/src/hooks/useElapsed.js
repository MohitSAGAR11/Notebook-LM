import { useEffect, useState } from "react";

const SECOND_MS = 1000;

/**
 * Whole seconds since a moment, updated every second.
 * @param {number | null} since a timestamp, or null to stand still at 0
 */
export function useElapsed(since) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return undefined;
    const id = setInterval(() => setNow(Date.now()), SECOND_MS);
    return () => clearInterval(id);
  }, [since]);
  return since ? Math.max(0, Math.floor((now - since) / SECOND_MS)) : 0;
}
