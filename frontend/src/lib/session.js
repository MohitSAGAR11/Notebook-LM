// Who is signed in, as plain data. No React and no requests, so the rules that
// keep one person's answers away from the next can be tested on their own.

export const initialSession = Object.freeze({
  status: "idle", // idle | loading | signed-in | signed-out | failed
  user: null,
  epoch: 0, // changes with the person; everything on screen is keyed by it
  switchingTo: null,
  error: null,
  notice: null,
  lastQuestion: null,
  carried: null,
});

const EXPIRED = "Your session has ended. Sign in again to carry on.";

/**
 * Hands out tickets, and only the newest one is good. A reply checks its
 * ticket before it touches the page, so a late one changes nothing.
 */
export function createGuard() {
  let current = 0;
  return {
    next() {
      const mine = ++current;
      return () => mine === current;
    },
    invalidate() {
      current += 1;
    },
  };
}

/** A question may follow a visitor between demo people, but never between accounts. */
function carriedQuestion(last, user) {
  if (!last) return null;
  const isSameAccount = last.userId === user.id;
  if (!isSameAccount && !(last.isDemo && user.isDemo)) return null;
  return { question: last.question, from: last.name };
}

const leave = (state, rest) => ({
  ...initialSession,
  epoch: state.epoch + 1,
  lastQuestion: state.lastQuestion,
  ...rest,
});

export function sessionReducer(state, action) {
  switch (action.type) {
    case "restoring":
      return { ...state, status: "loading", error: null };
    case "entering":
      if (state.status === "signed-in" && !action.isFresh) {
        return { ...state, switchingTo: action.persona, error: null, notice: null };
      }
      return leave(state, { status: "loading", switchingTo: action.persona });
    case "signed-in":
      return leave(state, {
        status: "signed-in",
        user: action.user,
        carried: carriedQuestion(state.lastQuestion, action.user),
      });
    case "asked": {
      if (!state.user) return state;
      const { id, name, isDemo } = state.user;
      return { ...state, lastQuestion: { question: action.question, userId: id, name, isDemo } };
    }
    case "failed":
      if (state.status === "signed-in") return { ...state, switchingTo: null, error: action.error };
      return leave(state, { status: action.canRetry ? "failed" : "signed-out", error: action.error });
    case "noticed":
      return { ...state, notice: action.notice, error: null };
    case "expired":
      return leave(state, { status: "signed-out", notice: EXPIRED });
    case "signed-out":
      return leave(state, { status: "signed-out", lastQuestion: null });
    default:
      return state;
  }
}

/**
 * What an app page has to do before it can show anything.
 * @param {typeof initialSession} session
 * @param {{ hasToken: boolean, as: string | null }} context `as` is the persona named in the address
 */
export function nextStep(session, { hasToken, as }) {
  switch (session.status) {
    case "idle":
      if (hasToken) return "restore";
      return as ? "enter" : "choose";
    case "loading":
      return "wait";
    case "failed":
      return "retry";
    case "signed-out":
      return as ? "enter" : "choose";
    default:
      if (!as) return "ready";
      if (as === session.user.personaKey) return "drop-link";
      // A link must not sign someone out of their own account.
      return session.user.isDemo ? "enter" : "refuse-link";
  }
}
