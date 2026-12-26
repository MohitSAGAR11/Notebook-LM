// One conversation as plain data, and the one request it may have in flight.
import { createGuard } from "../lib/session.js";
import { fileCitations } from "../lib/sources.js";

const HISTORY_TURNS = 3;

export const emptyConversation = Object.freeze({ turns: [], register: [] });

const patchTurn = (turns, id, patch) => turns.map((t) => (t.id === id ? { ...t, ...patch } : t));

export function conversationReducer(state, action) {
  const patch = (change) => ({ ...state, turns: patchTurn(state.turns, action.id, change) });
  switch (action.type) {
    case "asked": {
      const { id, question, at } = action;
      return { ...state, turns: [...state.turns, { id, question, status: "pending", startedAt: at }] };
    }
    case "asked-again":
      return patch({ status: "pending", startedAt: action.at, error: undefined });
    case "replied": {
      const { status, answer, citations, conflicts, trace } = action.reply;
      const { register, numbers } = fileCitations(state.register, citations);
      return { ...patch({ status, answer, numbers, conflicts, trace, isFresh: true }), register };
    }
    case "failed":
      return patch({ status: "failed", error: action.error });
    case "stopped":
      return patch({ status: "stopped" });
    case "read":
      return patch({ isFresh: false });
    case "cleared":
      return emptyConversation;
    default:
      return state;
  }
}

/** What the server needs to understand a follow-up: recent answered turns only. */
export function historyFrom(turns) {
  return turns
    .filter((t) => t.status === "answered")
    .slice(-HISTORY_TURNS)
    .flatMap((t) => [
      { role: "user", content: t.question },
      { role: "assistant", content: t.answer },
    ]);
}

/**
 * Runs one question at a time. Aborting a request doesn't guarantee that its
 * reply never lands, so every reply also has to show a current ticket.
 * @param {{ send: Function, dispatch: Function }} deps
 */
export function createExchange({ send, dispatch }) {
  const guard = createGuard();
  let current = null;

  const release = () => {
    const stopped = current;
    current = null;
    guard.invalidate();
    stopped?.controller.abort();
    return stopped;
  };

  return {
    /** @returns {boolean} false when another question is still running */
    start({ id, question, history }) {
      if (current) return false;
      const isCurrent = guard.next();
      const controller = new AbortController();
      current = { id, controller };
      const finish = (action) => {
        if (!isCurrent()) return;
        current = null;
        dispatch(action);
      };
      send({ question, history }, controller.signal).then(
        (reply) => finish({ type: "replied", id, reply }),
        (err) => finish({ type: "failed", id, error: err.message }),
      );
      return true;
    },
    stop() {
      const stopped = release();
      if (stopped) dispatch({ type: "stopped", id: stopped.id });
    },
    /** Drop the request without a trace: the person changed, or the page is gone. */
    close: release,
  };
}
