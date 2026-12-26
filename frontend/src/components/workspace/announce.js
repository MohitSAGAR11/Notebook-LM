import { plural } from "../pages/shared/format.js";

/** Used when the server sends passages without saying why. */
export const NO_ANSWER = "There is no written answer. These are the passages that match your question best.";

const MARKDOWN_SIGNS = /\[\d+\]|[*_`#>|]/g;

/** One sentence for screen readers when a turn changes. Failures announce themselves. */
export function announce(turn) {
  if (!turn) return "";
  const sources = plural(Object.keys(turn.numbers ?? {}).length, "source");
  const disagree = turn.conflicts?.length ? " Some of these documents disagree." : "";
  const lines = {
    pending: "Looking through your documents.",
    answered: `Answer ready, with ${sources}.${disagree} ${turn.answer?.replace(MARKDOWN_SIGNS, "")}`,
    refused: "The documents you can open don't answer this.",
    passages: `${turn.answer || NO_ANSWER} ${sources} found.${disagree}`,
    stopped: "Stopped.",
  };
  return lines[turn.status] ?? "";
}
