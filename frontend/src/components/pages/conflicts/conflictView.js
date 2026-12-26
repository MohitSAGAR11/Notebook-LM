// What a contradiction card says, worked out from the API shape.
import { formatDate } from "../shared/format.js";

const STAGES = {
  confirmed: {
    label: "Confirmed",
    tone: "orange",
    note: "Found by the local model and confirmed by a language model. A second check tried to disprove it and couldn't.",
  },
  candidate: {
    label: "Candidate",
    tone: "plain",
    note: "Found by the local model, not checked by a second one. It may be a false alarm.",
  },
};

const STATUSES = {
  resolved: { label: "Resolved", tone: "lime" },
  dismissed: { label: "Dismissed", tone: "plain" },
};

/** An unknown stage is treated as unchecked: never claim more certainty than we have. */
export const stageOf = (conflict) => STAGES[conflict.stage] ?? STAGES.candidate;

/** Null while a contradiction is still open. */
export const decisionOf = (conflict) => STATUSES[conflict.status] ?? null;

export function ageOf(conflict, side) {
  if (conflict.newer !== "a" && conflict.newer !== "b") return null;
  return conflict.newer === side ? "newer" : "older";
}

/** One sentence on which document is newer, or why we can't say. */
export function newerSentence(conflict) {
  const newer = conflict.newer === "a" || conflict.newer === "b" ? conflict[conflict.newer] : null;
  if (newer) return `“${newer.title}” is the newer of the two. Newer doesn't always mean right.`;
  const a = formatDate(conflict.a.updatedAt);
  const b = formatDate(conflict.b.updatedAt);
  if (a && b && a === b) return "Both documents were last updated on the same day.";
  return "We can't tell which document is newer.";
}

/**
 * Split a passage around its claim so the claim can be highlighted.
 * Returns null when the claim isn't a word-for-word part of the passage.
 */
export function splitAtClaim(text, claim) {
  const wanted = claim?.trim();
  const start = wanted ? text.indexOf(wanted) : -1;
  if (start < 0) return null;
  return { before: text.slice(0, start), claim: wanted, after: text.slice(start + wanted.length) };
}

export function countLine(conflicts) {
  const open = conflicts.filter((c) => !decisionOf(c));
  const confirmed = open.filter((c) => c.stage === "confirmed").length;
  const candidates = open.length - confirmed;
  if (open.length === 0) return "Nothing left to look at.";
  const parts = [
    confirmed > 0 && `${confirmed} confirmed`,
    candidates > 0 && `${candidates} not checked yet`,
  ].filter(Boolean);
  return `${open.length} open: ${parts.join(", ")}.`;
}
