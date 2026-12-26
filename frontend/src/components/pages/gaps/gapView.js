import { formatDate, plural } from "../shared/format.js";

/** Most asked first; the most recent wins a tie. Does not touch the input. */
export const byDemand = (gaps) =>
  gaps.toSorted((a, b) => b.count - a.count || Date.parse(b.lastAskedAt) - Date.parse(a.lastAskedAt));

export function gapsSummary(gaps) {
  const asked = gaps.reduce((sum, g) => sum + g.count, 0);
  return `${plural(gaps.length, "question")} without an answer, asked ${plural(asked, "time")} in total.`;
}

export function askedLine(gap) {
  const date = formatDate(gap.lastAskedAt);
  return date ? `Last asked ${date}` : "Date not recorded";
}

/** Whose questions these are. */
export function scopeLine({ isSample, isAdmin }) {
  if (isSample) return "These questions were made up for the demo company. Nobody really asked them.";
  if (isAdmin) return "Questions from everyone who signed in. Demo visitors are left out.";
  return "Only your own questions are listed here. Admins see everyone's.";
}
