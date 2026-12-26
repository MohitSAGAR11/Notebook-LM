import { useCallback, useEffect, useState } from "react";

const LOADING = { status: "loading", data: null, error: null };

/**
 * Load something when the page opens, and stop the request when it closes.
 * `load` must be a stable function that takes an AbortSignal.
 * @template T
 * @param {(signal: AbortSignal) => Promise<T>} load
 */
export function useResource(load) {
  const [state, setState] = useState(LOADING);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ status: "ready", data, error: null });
      },
      (error) => {
        if (!controller.signal.aborted) setState((prev) => ({ ...prev, status: "failed", error }));
      },
    );
    return () => controller.abort();
  }, [load, attempt]);

  /** Fetch again. Data already on screen stays there while it loads. */
  const reload = useCallback(() => {
    setState((prev) => ({ ...prev, status: "loading", error: null }));
    setAttempt((n) => n + 1);
  }, []);

  /** Apply a server response without refetching everything. */
  const update = useCallback((change) => {
    setState((prev) => (prev.data ? { ...prev, data: change(prev.data) } : prev));
  }, []);

  return { ...state, reload, update };
}
