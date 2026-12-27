// What the upload panel says about each step. The steps are in the order they happen.
// A label and its value share one line on a phone, so both are short.
const EARLIEST_GUESS_S = 5;
const SLOW_AFTER_S = 12;
const MINUTE_S = 60;

const percent = (progress) => `${Math.floor(progress * 100)}%`;

/**
 * @param {number} spent seconds so far
 * @param {number} progress share of the work that is done
 * @returns {string} nothing while a guess would be a bad one
 */
export function timeLeft(spent, progress) {
  if (spent < EARLIEST_GUESS_S || progress <= 0) return "";
  const seconds = (spent * (1 - progress)) / progress;
  return `${Math.max(1, Math.round(seconds / MINUTE_S))} min left`;
}

const STEPS = [
  {
    label: "Reading the file",
    phases: ["reading"],
    say: ({ page, pages }) => (pages ? `Page ${page} of ${pages}` : "Opening"),
  },
  {
    label: "Preparing for search",
    phases: ["preparing"],
    say: ({ step, progress, spentMs }) =>
      step === "model"
        ? `Loading, ${percent(progress)}`
        : [percent(progress), timeLeft(spentMs / 1000, progress)].filter(Boolean).join(", "),
  },
  {
    label: "Saving it",
    phases: ["sending", "saving"],
    say: ({ name, progress }, elapsed) => (name === "sending" ? `Sending, ${percent(progress)}` : `${elapsed}s`),
  },
];

/**
 * @param {object} phase see hooks/upload.js
 * @param {number} elapsed seconds since `phase.since`
 * @returns {{ label: string, value: string, state: "done" | "current" | "waiting" }[]}
 */
export function stepsOf(phase, elapsed) {
  const current = STEPS.findIndex(({ phases }) => phases.includes(phase.name));
  return STEPS.map(({ label, say }, i) => {
    if (i < current) return { label, value: "Done", state: "done" };
    if (i > current) return { label, value: "Waiting", state: "waiting" };
    return { label, value: say(phase, elapsed), state: "current" };
  });
}

/** The share for the bar, or null when nobody knows it. */
export const progressOf = ({ name, pages, progress }) =>
  name === "saving" || (name === "reading" && !pages) ? null : progress;

/** What the person may do meanwhile. */
export function noteFor({ name }, elapsed) {
  if (name !== "saving") {
    return "Your browser does this, so keep this tab open, and on a phone in front. Only the text is sent, not the file. You can use the other pages meanwhile.";
  }
  const slow = elapsed >= SLOW_AFTER_S ? "Still working. A long file takes a while on a small server. " : "";
  return `${slow}The text has arrived, so this can't be stopped. You can use the other pages meanwhile. To remove the file, delete it from the library afterwards.`;
}

const STATUS = {
  reading: "Reading your file.",
  preparing: "Preparing your file for search. A long one takes some minutes.",
  sending: "Sending the text of your file.",
  saving: "The text arrived and is being saved. This can't be stopped.",
};

/** For screen readers, once for each step. */
export const statusOf = ({ name }) => STATUS[name] ?? "";
