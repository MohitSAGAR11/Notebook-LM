import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Run one change at a time. The lock is a ref because two clicks can land
 * before React re-renders a disabled button.
 */
export function useSubmit() {
  const lockRef = useRef(false);
  const controllerRef = useRef(null);
  const [busy, setBusy] = useState(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  /**
   * @param {string} name what is running, so the right button can show it
   * @param {(signal: AbortSignal) => Promise<void>} task
   * @param {(error: Error) => void} onError not called when the request was cancelled
   * @returns {Promise<boolean>} false when it was ignored, cancelled or failed
   */
  const run = useCallback(async (name, task, onError) => {
    if (lockRef.current) return false;
    lockRef.current = true;
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(name);
    try {
      await task(controller.signal);
      return !controller.signal.aborted;
    } catch (error) {
      if (!controller.signal.aborted) onError(error);
      return false;
    } finally {
      lockRef.current = false;
      setBusy(null);
    }
  }, []);

  const cancel = useCallback(() => controllerRef.current?.abort(), []);

  return { busy, run, cancel };
}
