import { useEffect, useRef, useState } from "react";

const SCRIPT_URL = "https://accounts.google.com/gsi/client";
const BUTTON = { type: "standard", theme: "filled_black", size: "large", text: "signin_with", shape: "rectangular", width: 300 };

let library = null;
let initializedFor = null;
let onCredential = null; // the mounted button's handler

function loadLibrary() {
  library ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve(window.google.accounts.id);
    script.onerror = () => {
      script.remove();
      library = null; // allow another try
      reject(new Error("Google sign-in didn't load. A blocker or your network may have stopped it."));
    };
    document.head.append(script);
  });
  return library;
}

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
    loadLibrary().then(
      (google) => {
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
