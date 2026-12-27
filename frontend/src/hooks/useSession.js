import { useCallback, useEffect, useReducer, useState } from "react";
import { getMe, signInAsPersona, signInWithGoogle } from "../lib/api.js";
import { SESSION_EXPIRED, getToken, setToken } from "../lib/http.js";
import { createGuard, initialSession, nextStep, sessionReducer } from "../lib/session.js";

const OWN_ACCOUNT = "You're signed in with your own account. Sign out first to look around as a demo person.";

function useSignIn(dispatch, guard) {
  // Only the newest attempt may set a token, so two quick clicks can't mix people up.
  const enter = useCallback(
    async (load) => {
      const isCurrent = guard.next();
      try {
        const { token, user } = await load();
        if (!isCurrent()) return;
        setToken(token);
        dispatch({ type: "signed-in", user });
      } catch (err) {
        if (isCurrent()) dispatch({ type: "failed", error: err.message });
      }
    },
    [dispatch, guard],
  );

  const enterAs = useCallback(
    (persona, { isFresh = false } = {}) => {
      if (isFresh) setToken(null);
      dispatch({ type: "entering", persona, isFresh });
      return enter(() => signInAsPersona(persona));
    },
    [dispatch, enter],
  );

  const enterWithGoogle = useCallback(
    (credential) => {
      dispatch({ type: "entering", persona: null, isFresh: true });
      return enter(() => signInWithGoogle(credential));
    },
    [dispatch, enter],
  );

  return { enterAs, enterWithGoogle };
}

/** The signed-in person and every way that can change. See lib/session.js for the rules. */
export function useSession() {
  const [session, dispatch] = useReducer(sessionReducer, initialSession);
  const [guard] = useState(createGuard);
  const { enterAs, enterWithGoogle } = useSignIn(dispatch, guard);

  useEffect(() => {
    const onExpired = () => {
      guard.invalidate();
      setToken(null);
      dispatch({ type: "expired" });
    };
    window.addEventListener(SESSION_EXPIRED, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED, onExpired);
  }, [guard]);

  const restore = useCallback(async () => {
    const isCurrent = guard.next();
    dispatch({ type: "restoring" });
    try {
      const { user } = await getMe();
      if (isCurrent()) dispatch({ type: "signed-in", user });
    } catch (err) {
      // An expired token has already been handled by the event above.
      if (isCurrent()) dispatch({ type: "failed", error: err.message, canRetry: true });
    }
  }, [guard]);

  const signOut = useCallback(() => {
    guard.invalidate();
    setToken(null);
    window.google?.accounts?.id?.disableAutoSelect();
    dispatch({ type: "signed-out" });
  }, [guard]);

  const noteQuestion = useCallback((question) => dispatch({ type: "asked", question }), []);
  const notice = useCallback((text) => dispatch({ type: "noticed", notice: text }), []);

  return { session, restore, enterAs, enterWithGoogle, signOut, noteQuestion, notice };
}

/**
 * Does whatever an app page needs before it can show anything: restore the
 * session, or sign in as the person named in the address.
 * @returns {ReturnType<typeof nextStep> | "none"} "none" on the front page
 */
export function useSessionStep({ session, restore, enterAs, notice }, { route, dropPersona }) {
  const { as, name } = route;
  const step = name === "landing" ? "none" : nextStep(session, { hasToken: Boolean(getToken()), as });

  useEffect(() => {
    if (step === "restore") restore();
    if (step === "enter") enterAs(as, { isFresh: true });
    if (step === "refuse-link") notice(OWN_ACCOUNT);
    if (step === "enter" || step === "drop-link" || step === "refuse-link") dropPersona();
  }, [step, as, restore, enterAs, notice, dropPersona]);

  return step;
}
