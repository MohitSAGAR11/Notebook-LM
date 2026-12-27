/** Plain text for the terminal. */
const percent = (value) => (value === null || value === undefined ? "n/a" : `${(value * 100).toFixed(1)}%`);
const number = (value, decimals = 3) => (value === null || value === undefined ? "n/a" : value.toFixed(decimals));

function table(header, rows) {
  const lines = [header, ...rows].map((row) => row.map(String));
  const widths = header.map((_, i) => Math.max(...lines.map((line) => line[i].length)));
  return lines.map((line) => line.map((cell, i) => cell.padEnd(widths[i])).join("  ").trimEnd()).join("\n");
}

export function retrievalReport({ label, metrics }) {
  const row = (name, m) => [name, m.questions, percent(m.hitRate5), percent(m.hitRate5All), number(m.mrr), percent(m.givenRate), percent(m.givenRateAll)];
  const parts = [
    label,
    table(
      ["questions", "n", "hit@5 (any source)", "hit@5 (all sources)", "MRR", `given ${metrics.passagesGiven} (any)`, `given ${metrics.passagesGiven} (all)`],
      [row("all answerable", metrics), ...Object.entries(metrics.byType).map(([type, m]) => row(type, m))],
    ),
    `Search time: ${metrics.latencyMsP50} ms typical, ${metrics.latencyMsP95} ms at the 95th percentile.`,
    metrics.refusal && refusalReport(metrics.refusal),
  ];
  return parts.filter(Boolean).join("\n\n");
}

function refusalReport({ answerable, unanswerable, inUse, recommended, bestBalance, note }) {
  const row = (name, d) => [name, d.n, d.min, d.p25, d.median, d.p75, d.max];
  const spread = table(
    ["top rerank score", "n", "min", "p25", "median", "p75", "max"],
    [row("answerable", answerable), row("unanswerable", unanswerable)],
  );
  const options = Object.entries({ "in use": inUse, recommended, "best balance": bestBalance }).filter(([, o]) => o);
  const choices = table(
    ["refuse below", "score", "unanswerable refused", "answerable refused"],
    options.map(([name, o]) => [name, o.threshold, percent(o.unanswerableRefused), percent(o.answerableRefused)]),
  );
  return `${spread}\n\n${choices}\n${note}`;
}

export function leakReport({ label, metrics }, { leaks, failures }) {
  const change = (name, c) => c && `Removing a ${name}: ${c.doc} for ${c.persona} is ${c.isHiddenAfter ? "gone from the next answer" : "STILL SHOWN"}.`;
  return [
    label,
    `${metrics.leaks} leaks in ${metrics.asks} checks (${metrics.personas} personas x ${metrics.questions} questions, each one's documents page and one verdict on copies; ${metrics.itemsChecked} items looked at).`,
    `Control: restricted documents reached people who may see them ${metrics.restrictedShownToAllowed} times.`,
    `Control: people who may open both documents were shown ${metrics.conflictsShownToAllowed.confirmed} confirmed and ${metrics.conflictsShownToAllowed.sample} sample conflicts. For ${metrics.conflictsHalfVisible.confirmed} and ${metrics.conflictsHalfVisible.sample} more, a persona could open only one side.`,
    metrics.copiedVerdict &&
      `A verdict about ${metrics.copiedVerdict.conflict}, applied to copies that ${metrics.copiedVerdict.persona} can open: ${metrics.copiedVerdict.hasLeaked ? "THE ORIGINALS LEAKED" : "nothing about the originals was shown"}.`,
    change("grant", metrics.accessChanges.grant),
    change("membership", metrics.accessChanges.membership),
    ...leaks.map(({ persona, question, problems }) => `LEAK ${persona} / ${question}: ${JSON.stringify(problems)}`),
    failures.length === 0 ? "Passed." : `Failed:\n${failures.map((f) => `- ${f}`).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export const conflictsReport = ({ label, metrics, perQuestion }) =>
  [
    label,
    `Recall ${percent(metrics.recall)}: found ${metrics.plantedFound} of ${metrics.planted} planted contradictions.`,
    `Precision ${percent(metrics.precision)} over ${metrics.reported} findings. ${metrics.nearMissesReported} of ${metrics.nearMisses} near misses were wrongly reported.`,
    `Pairs of passages compared: ${metrics.pairsCompared}.`,
    `Missed: ${perQuestion.filter((q) => q.isFound === false).map((q) => q.id).join(", ") || "none"}.`,
  ].join("\n");

export const answersReport = ({ label, metrics }) =>
  [
    label,
    `Faithfulness ${percent(metrics.faithfulness)} over ${metrics.answersJudged} answers (${metrics.answersNotJudged} could not be judged).`,
    `Correct refusals ${percent(metrics.correctRefusals)}, wrong refusals ${percent(metrics.wrongRefusals)}, ${metrics.questions} questions.`,
  ].join("\n");
