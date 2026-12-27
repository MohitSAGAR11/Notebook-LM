import { useEffect, useRef, useState } from "react";
import { loadAccounts } from "../lib/googleScripts.js";

const BUTTON = { type: "standard", theme: "filled_black", size: "large", text: "signin_with", shape: "rectangular", width: 300 };

let initializedFor = null;
let onCredential = null; // the mounted button's handler

/** Google keeps one configuration per page, and asks for initialize to run once. */
function initialize(google, clientId) {
  if (initializedFor === clientId) return;
  google.initialize({
    client_id: clientId,
    callback: ({ credential }) => onCredential?.(credential),
    use_fedcm_for_button: true,
  });
  initializedFor = clientId;
}

/**
 * Draws Google's own button. The library is only fetched when this is used.
 * @param {string} clientId
 * @param {(credential: string) => void} onSignIn
 */
export function useGoogleButton(clientId, onSignIn) {
  const slotRef = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ status: "loading", error: null });

  useEffect(() => {
    onCredential = onSignIn;
    return () => {
      if (onCredential === onSignIn) onCredential = null;
    };
  }, [onSignIn]);

  useEffect(() => {
    let isCurrent = true;
    loadAccounts().then(
      ({ id: google }) => {
        if (!isCurrent || !slotRef.current) return;
        initialize(google, clientId);
        slotRef.current.replaceChildren();
        google.renderButton(slotRef.current, BUTTON);
        setState({ status: "ready", error: null });
      },
      (error) => isCurrent && setState({ status: "failed", error }),
    );
    return () => {
      isCurrent = false;
    };
  }, [clientId, attempt]);

  const retry = () => {
    setState({ status: "loading", error: null });
    setAttempt((n) => n + 1);
  };
  return { slotRef, retry, ...state };
}
