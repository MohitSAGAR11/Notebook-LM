// Small display helpers shared by the pages. No React, so they can be tested alone.

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const DAY_TIME = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const RELATIVE = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const ONE_DAY = 24 * HOUR;
const RELATIVE_UNTIL = 7 * ONE_DAY; // older than a week reads better as a date

function toDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "14 Dec 2026", or null when there is no usable date. */
export function formatDate(value) {
  const date = toDate(value);
  return date ? DAY.format(date) : null;
}

/** "14 Dec 2026, 09:30", or null. */
export function formatDateTime(value) {
  const date = toDate(value);
  return date ? DAY_TIME.format(date) : null;
}

/** "5 minutes ago", falling back to the date after a week. */
export function formatSince(value, now = new Date()) {
  const date = toDate(value);
  if (!date) return null;
  const seconds = Math.round((now.getTime() - date.getTime()) / 1000);
  if (seconds < MINUTE) return "just now"; // also covers a server clock slightly ahead
  if (seconds < HOUR) return RELATIVE.format(-Math.floor(seconds / MINUTE), "minute");
  if (seconds < ONE_DAY) return RELATIVE.format(-Math.floor(seconds / HOUR), "hour");
  if (seconds < RELATIVE_UNTIL) return RELATIVE.format(-Math.floor(seconds / ONE_DAY), "day");
  return formatDate(value);
}

/** plural(1, "file") -> "1 file"; plural(3, "reply", "replies") -> "3 replies" */
export function plural(count, one, many = `${one}s`) {
  return `${count.toLocaleString("en-GB")} ${count === 1 ? one : many}`;
}

/** ["a", "b", "c"] -> "a, b and c" */
export function joinNames(names) {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Links come from synced content, so only plain web addresses are followed. */
export function safeUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null; // not an absolute address: show the title without a link
  }
}
