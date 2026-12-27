import { useEffect } from "react";

/** Keeps the screen on while the browser has minutes of work: a phone that locks itself would stop half-way. */
export function useWakeLock(isNeeded) {
  useEffect(() => {
    if (!isNeeded || !navigator.wakeLock) return undefined;
    let lock = null;
    let isOver = false;
    const hold = async () => {
      if (document.visibilityState !== "visible") return; // the browser refuses, and asks for nothing until we're back
      try {
        const held = await navigator.wakeLock.request("screen");
        if (isOver) await held.release();
        else lock = held;
      } catch {
        // A phone that saves its battery says no. The work goes on, only without this.
      }
    };
    hold();
    document.addEventListener("visibilitychange", hold); // leaving the tab ends it
    return () => {
      isOver = true;
      document.removeEventListener("visibilitychange", hold);
      lock?.release().catch(() => {});
    };
  }, [isNeeded]);
}
