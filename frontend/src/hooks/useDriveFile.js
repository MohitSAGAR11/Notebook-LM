import { useCallback, useEffect, useRef, useState } from "react";
import { askForToken, chooseFile, driveFile } from "../lib/googleDrive.js";
import { loadAccounts, loadPicker } from "../lib/googleScripts.js";

const IDLE = Object.freeze({ status: "idle", name: null, error: null });

/**
 * Pick one file from the visitor's own Google Drive. It belongs above the
 * pages, like the upload it leads to: asking a question meanwhile must not end it.
 * @param {(file: File, limits: object) => void} onFile
 */
export function useDriveFile(onFile) {
  const [state, setState] = useState(IDLE); // idle | choosing | fetching | failed
  const controllerRef = useRef(null);
  useEffect(() => () => controllerRef.current?.abort(), []);

  /** Fetched before the click when possible: browsers block a window that opens long after it. */
  const prepare = useCallback(() => {
    Promise.all([loadAccounts(), loadPicker()]).catch(() => {}); // the click tries again and reports it
  }, []);

  /** @param {{ googleClientId: string, googlePicker: { apiKey: string, appId: string }, upload: object }} config from /api/config */
  const pick = async ({ googleClientId, googlePicker, upload: limits }) => {
    if (state.status === "fetching") return;
    controllerRef.current?.abort(); // a window of Google's that was lost must not block the next try
    const controller = new AbortController();
    controllerRef.current = controller;
    const { signal } = controller;
    const show = (next) => !signal.aborted && setState({ ...IDLE, ...next });
    show({ status: "choosing" });
    try {
      const [accounts, picker] = await Promise.all([loadAccounts(), loadPicker()]);
      const token = await askForToken(accounts.oauth2, googleClientId);
      if (!token || signal.aborted) return show(IDLE);
      const doc = await chooseFile(picker, { token, ...googlePicker, origin: window.location.origin, signal });
      if (!doc || signal.aborted) return show(IDLE);
      show({ status: "fetching", name: doc.name });
      const file = await driveFile(doc, { token, limits, signal });
      if (signal.aborted) return;
      show(IDLE);
      onFile(file, limits);
    } catch (error) {
      show({ status: "failed", error });
    }
  };

  const dismiss = useCallback(() => setState((now) => (now.status === "failed" ? IDLE : now)), []);
  return { ...state, isBusy: state.status === "fetching", pick, prepare, dismiss };
}
