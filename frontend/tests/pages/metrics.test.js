import assert from "node:assert/strict";
import test from "node:test";
import {
  allRuns,
  commitOf,
  formatMs,
  formatScore,
  formatShare,
  latestRun,
  leakView,
  metricRows,
  NOT_MEASURED,
  sizeOf,
  VERSIONS,
} from "../../src/components/pages/quality/metrics.js";

const run = (version, kind, metrics, createdAt = "2026-12-20T10:00:00Z") => ({
  version,
  kind,
  metrics,
  createdAt,
  label: `${version} ${kind}`,
});
const cell = (rows, key, version) => rows.find((r) => r.key === key).cells.find((c) => c.version === version);

test("a missing metric says so and is never zero, a dash or a bar", () => {
  for (const format of [formatShare, formatScore, formatMs]) {
    for (const missing of [null, undefined, Number.NaN]) assert.equal(format(missing), NOT_MEASURED);
  }
  const rows = metricRows([]);
  for (const { cells } of rows) {
    for (const c of cells) assert.deepEqual([c.text, c.isMeasured, c.share], [NOT_MEASURED, false, null]);
  }
});

test("a measured zero is shown as zero, not as missing", () => {
  const rows = metricRows([run("v1", "retrieval", { hitRate5: 0 })]);
  assert.equal(cell(rows, "hitRate5", "v1").text, "0%");
  assert.equal(cell(rows, "hitRate5", "v1").isMeasured, true);
});

test("rounding never hides a leak or invents a perfect score", () => {
  assert.equal(formatShare(0.0004), "under 0.1%");
  assert.equal(formatShare(0.9996), "over 99.9%");
  assert.equal(formatShare(0.846), "84.6%");
  assert.equal(formatShare(1), "100%");
});

test("milliseconds switch to seconds when they get long", () => {
  assert.equal(formatMs(84.4), "84 ms");
  assert.equal(formatMs(1840), "1.8 s");
});

test("finding any right passage and finding all of them are separate numbers", () => {
  const rows = metricRows([run("v2", "retrieval", { hitRate5: 0.9, hitRate5All: 0.78 })]);
  assert.equal(cell(rows, "hitRate5", "v2").text, "90%");
  assert.equal(cell(rows, "hitRate5All", "v2").text, "78%");
});

test("the newest run of each version wins", () => {
  const runs = [
    run("v2", "retrieval", { mrr: 0.5 }, "2026-12-01T00:00:00Z"),
    run("v2", "retrieval", { mrr: 0.8 }, "2026-12-19T00:00:00Z"),
    run("v1", "retrieval", { mrr: 0.4 }, "2026-12-20T00:00:00Z"),
  ];
  assert.equal(latestRun(runs, "v2", "retrieval").metrics.mrr, 0.8);
  assert.equal(cell(metricRows(runs), "mrr", "v2").text, "0.80");
  assert.equal(latestRun(runs, "v2", "answers"), null);
});

test("shares draw against 100%, durations against the slower version", () => {
  const rows = metricRows([
    run("v1", "retrieval", { hitRate5: 0.5, latencyMsP50: 400 }),
    run("v2", "retrieval", { hitRate5: 0.9, latencyMsP50: 100 }),
  ]);
  assert.equal(cell(rows, "hitRate5", "v1").share, 0.5);
  assert.equal(cell(rows, "latencyMsP50", "v1").share, 1);
  assert.equal(cell(rows, "latencyMsP50", "v2").share, 0.25);
});

test("the leak headline is only clean for a measured zero", () => {
  assert.equal(leakView(null).state, "unknown");
  assert.equal(leakView(run("v2", "leak", {})).state, "unknown");
  assert.equal(leakView(run("v2", "leak", { leakRate: 0 })).state, "clean");
  const leaking = leakView(run("v2", "leak", { leakRate: 0.0001 }));
  assert.equal(leaking.state, "leaking");
  assert.notEqual(leaking.value, "0%");
});

test("allRuns keeps every label as sent, newest first, and skips what never ran", () => {
  const data = {
    versions: [run("v1", "retrieval", {}, "2026-12-01T00:00:00Z")],
    leak: run("v2", "leak", {}, "2026-12-19T00:00:00Z"),
    conflicts: null,
  };
  assert.deepEqual(allRuns(data).map((r) => r.label), ["v2 leak", "v1 retrieval"]);
});

test("a commit with unsaved changes isn't passed off as that commit", () => {
  assert.equal(commitOf({ gitSha: "9fd9ea7c0ffee" }), "commit 9fd9ea7");
  assert.equal(commitOf({ gitSha: "9fd9ea7-dirty" }), "commit 9fd9ea7 with uncommitted changes");
  assert.equal(commitOf({ gitSha: null }), null);
});

test("a run says how much was measured, or that nobody recorded it", () => {
  assert.equal(sizeOf(run("v2", "retrieval", { questions: 60 })), "60 questions");
  assert.equal(sizeOf(run("v2", "conflicts", { planted: 8 })), "8 planted contradictions");
  assert.equal(sizeOf(run("v2", "leak", { questions: 60, personas: 4 })), "60 questions, asked by 4 people");
  assert.equal(
    sizeOf(run("v2", "retrieval", { questions: 50, unanswerableQuestions: 10 })),
    "50 questions with an answer, 10 without",
  );
  assert.equal(sizeOf(run("v2", "leak", {})), "Number of questions not recorded");
});

test("the free server's version stands next to the other two and is marked as the live one", () => {
  assert.deepEqual(VERSIONS.map((v) => v.key), ["v1", "v2", "v2-small"]);
  assert.deepEqual(VERSIONS.filter((v) => v.isLive).map((v) => v.name), ["Version 2 on the free server"]);
  const rows = metricRows([
    run("v2", "retrieval", { hitRate5: 0.92, latencyMsP50: 1900 }),
    run("v2-small", "retrieval", { hitRate5: 0.88, latencyMsP50: 19 }),
  ]);
  assert.equal(cell(rows, "hitRate5", "v2").text, "92%");
  assert.equal(cell(rows, "hitRate5", "v2-small").text, "88%");
  assert.equal(cell(rows, "latencyMsP50", "v2-small").share, 0.01);
  assert.equal(cell(rows, "faithfulness", "v2-small").text, NOT_MEASURED, "v2's own result is never borrowed");
});

test("what reaches the language model is shown with how many passages each version gives it", () => {
  const rows = metricRows([
    run("v1", "retrieval", { hitRate5: 0.7 }), // measured before these fields existed
    run("v2", "retrieval", { givenRate: 0.9, passagesGiven: 5 }),
    run("v2-small", "retrieval", { givenRate: 0.92, passagesGiven: 12 }),
  ]);
  const shown = VERSIONS.map(({ key }) => cell(rows, "givenRate", key)).map((c) => [c.text, c.note]);
  assert.deepEqual(shown, [
    [NOT_MEASURED, null],
    ["90%", "with 5 passages"],
    ["92%", "with 12 passages"],
  ]);
  assert.equal(cell(rows, "hitRate5", "v2-small").note, null);

  const uncounted = metricRows([run("v2", "retrieval", { givenRate: 0.9 })]);
  assert.deepEqual([cell(uncounted, "givenRate", "v2").text, cell(uncounted, "givenRate", "v2").note], ["90%", null]);
});
