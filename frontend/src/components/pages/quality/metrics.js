// Turns evaluation runs into rows for the Quality page. The one rule here:
// a number nobody measured is never shown as zero, a dash or a bar.
import { plural } from "../shared/format.js";

export const NOT_MEASURED = "Not measured yet";
export const VERSIONS = [
  { key: "v1", name: "Version 1" },
  { key: "v2", name: "Version 2" },
  // Without the reranker, which is too slow for one shared processor.
  { key: "v2-small", name: "Version 2 on the free server", isLive: true },
];

const MS_PER_SECOND = 1000;
const SMALLEST_SHOWN = 0.001; // 0.1%

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);

/** 0.846 -> "84.6%". Never rounds a real leak down to 0% or a miss up to 100%. */
export function formatShare(value) {
  if (!isNumber(value)) return NOT_MEASURED;
  if (value > 0 && value < SMALLEST_SHOWN) return "under 0.1%";
  if (value < 1 && value > 1 - SMALLEST_SHOWN) return "over 99.9%";
  return `${Number((value * 100).toFixed(1))}%`;
}

export const formatScore = (value) => (isNumber(value) ? value.toFixed(2) : NOT_MEASURED);

export function formatMs(value) {
  if (!isNumber(value)) return NOT_MEASURED;
  if (value < MS_PER_SECOND) return `${Math.round(value)} ms`;
  return `${(value / MS_PER_SECOND).toFixed(1)} s`;
}

const WHERE_TIMED = "Timed on the computer that ran the evaluation, not on this site.";

const METRICS = [
  {
    key: "hitRate5",
    kind: "retrieval",
    title: "Hit rate @5",
    explain: "How often a right passage is among the five found for a question. Higher is better.",
    format: formatShare,
  },
  {
    key: "hitRate5All",
    kind: "retrieval",
    title: "All passages @5",
    explain: "Some questions need more than one passage. How often every one of them is among the five. Higher is better.",
    format: formatShare,
  },
  {
    key: "givenRate",
    kind: "retrieval",
    title: "Reaches the language model",
    explain: "How often a right passage is among those the language model is given to write from. Higher is better.",
    format: formatShare,
    note: ({ passagesGiven }) => (isNumber(passagesGiven) ? `with ${plural(passagesGiven, "passage")}` : null),
  },
  {
    key: "mrr",
    kind: "retrieval",
    title: "MRR",
    explain:
      "Mean reciprocal rank: how near the top the first right passage is. 1.00 means always first, 0.50 means always second. Higher is better.",
    format: formatScore,
  },
  {
    key: "latencyMsP50",
    kind: "retrieval",
    title: "Typical search time (p50)",
    explain: `Half of the searches finish faster than this. ${WHERE_TIMED} Lower is better.`,
    format: formatMs,
    isDuration: true,
  },
  {
    key: "latencyMsP95",
    kind: "retrieval",
    title: "Slow search time (p95)",
    explain: `95 of 100 searches finish faster than this. ${WHERE_TIMED} Lower is better.`,
    format: formatMs,
    isDuration: true,
  },
  {
    key: "faithfulness",
    kind: "answers",
    title: "Faithfulness",
    explain:
      "How much of each answer is backed by the passages it cites, judged by a language model. RAGAS-style, not the RAGAS library. Higher is better.",
    format: formatShare,
  },
  {
    key: "correctRefusals",
    kind: "answers",
    title: "Correct refusals",
    explain: "How often it says it doesn't know when the documents hold no answer. Higher is better.",
    format: formatShare,
  },
];

/** The newest run of one kind for one version, or null. */
export function latestRun(runs, version, kind) {
  return runs
    .filter((r) => r.version === version && r.kind === kind)
    .reduce((best, r) => (!best || Date.parse(r.createdAt) > Date.parse(best.createdAt) ? r : best), null);
}

const barLength = (value, longest) => (longest > 0 ? Math.min(1, Math.max(0, value / longest)) : 0);

/**
 * One entry per metric, with a cell for each version.
 * `share` is the bar length from 0 to 1, or null when nothing was measured.
 * `note` says under what condition a number holds, or is null.
 */
export function metricRows(runs) {
  return METRICS.map((metric) => {
    const measured = VERSIONS.map(({ key }) => latestRun(runs, key, metric.kind)?.metrics ?? {});
    const values = measured.map((metrics) => metrics[metric.key]);
    const longest = metric.isDuration ? Math.max(0, ...values.filter(isNumber)) : 1;
    return {
      key: metric.key,
      title: metric.title,
      explain: metric.explain,
      cells: VERSIONS.map(({ key, name, isLive = false }, i) => ({
        version: key,
        name,
        isLive,
        text: metric.format(values[i]),
        isMeasured: isNumber(values[i]),
        note: (isNumber(values[i]) && metric.note?.(measured[i])) || null,
        share: isNumber(values[i]) ? barLength(values[i], longest) : null,
      })),
    };
  });
}

/** The headline. `state` drives colour; `text` always says the same thing in words. */
export function leakView(run) {
  const rate = run?.metrics?.leakRate;
  if (!isNumber(rate)) return { state: "unknown", value: NOT_MEASURED, text: "The leak test hasn't reported a result here yet." };
  if (rate === 0) {
    return { state: "clean", value: "0%", text: "No question returned anything from a document the person asking couldn't open." };
  }
  return {
    state: "leaking",
    value: formatShare(rate),
    text: "Some questions returned something from a document the person asking couldn't open. This must be fixed.",
  };
}

export const CONFLICT_METRICS = [
  { key: "recall", title: "Found", explain: "Of the contradictions planted in the demo company, how many the scan found (recall)." },
  { key: "precision", title: "Right", explain: "Of the contradictions it reported, how many are ones we planted (precision)." },
];

/** Every run on the page, newest first, so each label can be shown as sent. */
export function allRuns({ versions = [], leak, conflicts }) {
  return [...versions, leak, conflicts]
    .filter((run) => run?.label)
    .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

const questionsLine = ({ questions, unanswerableQuestions: without }) =>
  isNumber(without) ? `${plural(questions, "question")} with an answer, ${without} without` : plural(questions, "question");

const DIRTY = "-dirty";
const SHORT_SHA = 7;

/** Which code was measured, or null when that wasn't recorded. */
export function commitOf({ gitSha }) {
  if (!gitSha) return null;
  const isDirty = gitSha.endsWith(DIRTY);
  return `commit ${gitSha.replace(DIRTY, "").slice(0, SHORT_SHA)}${isDirty ? " with uncommitted changes" : ""}`;
}

/** How much was measured, in words. */
export function sizeOf({ metrics = {} }) {
  const parts = [
    isNumber(metrics.questions) && questionsLine(metrics),
    isNumber(metrics.personas) && `asked by ${plural(metrics.personas, "person", "people")}`,
    isNumber(metrics.planted) && plural(metrics.planted, "planted contradiction"),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "Number of questions not recorded";
}
