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

const EXPIRED = "Your session has ended. Choose how to carry on.";
const VISIT_OVER = "Your visit is over and your files are deleted. You can start again with a new file.";

/** Stands where a link names a demo person, and means "me, with my own file and no account". */
export const GUEST = "guest";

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
      return leave(state, { status: "signed-out", notice: action.isVisit ? VISIT_OVER : EXPIRED });
    case "signed-out":
      return leave(state, { status: "signed-out", lastQuestion: null, notice: action.notice ?? null });
    default:
      return state;
  }
}

const keyOf = (user) => (user.isGuest ? GUEST : user.personaKey);

/** Why a link didn't change who is signed in. */
export function refusalFor(user, as) {
  if (user.isGuest) return "You're using your own files. Leave first to look around as a demo person.";
  return as === GUEST
    ? "You're signed in, so you can already add your own files."
    : "You're signed in with your own account. Sign out first to look around as a demo person.";
}

/**
 * What an app page has to do before it can show anything.
 * @param {typeof initialSession} session
 * @param {{ hasToken: boolean, as: string | null }} context `as` is who the address names: a persona, or GUEST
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
      if (as === keyOf(session.user)) return "drop-link";
      // A link must not sign someone out of their own account, or away from their own files.
      return session.user.isDemo ? "enter" : "refuse-link";
  }
}
