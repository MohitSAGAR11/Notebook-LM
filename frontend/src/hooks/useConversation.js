import { useCallback, useEffect, useReducer, useState } from "react";
import { askQuestion } from "../lib/api.js";
import { conversationReducer, createExchange, emptyConversation, historyFrom } from "./conversation.js";

let turnCount = 0;
const nextTurnId = () => `turn-${(turnCount += 1)}`;

/**
 * The conversation of one signed-in person. It lives above the pages, so
 * looking something up in the library doesn't lose it, and it is thrown away
 * with its component when the person changes.
 * @param {(question: string) => void} onAsked
 */
export function useConversation(onAsked) {
  const [state, dispatch] = useReducer(conversationReducer, emptyConversation);
  const [exchange] = useState(() => createExchange({ send: askQuestion, dispatch }));
  const { turns, register } = state;

  useEffect(() => () => exchange.close(), [exchange]);

  const ask = (text) => {
    const question = text.trim();
    if (!question) return false;
    const id = nextTurnId();
    if (!exchange.start({ id, question, history: historyFrom(turns) })) return false;
    dispatch({ type: "asked", id, question, at: Date.now() });
    onAsked(question);
    return true;
  };

  const askAgain = (id) => {
    const index = turns.findIndex((t) => t.id === id);
    if (index < 0) return;
    const { question } = turns[index];
    if (!exchange.start({ id, question, history: historyFrom(turns.slice(0, index)) })) return;
    dispatch({ type: "asked-again", id, at: Date.now() });
  };

  const clear = () => {
    exchange.close();
    dispatch({ type: "cleared" });
  };

  const stop = useCallback(() => exchange.stop(), [exchange]);
  const markRead = useCallback((id) => dispatch({ type: "read", id }), []);
  const isAsking = turns.some((t) => t.status === "pending");

  return { turns, register, isAsking, ask, askAgain, stop, clear, markRead };
}
