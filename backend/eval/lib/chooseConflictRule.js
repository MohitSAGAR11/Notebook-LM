/**
 * How the local contradiction rule in src/conflicts/screen.js was chosen:
 *   node eval/lib/chooseConflictRule.js
 * Every combination is scored on conflictPairs.json, never on the planted
 * contradictions. The criterion was fixed first: the best F2, which counts
 * recall double, because the LLM stage can remove a false alarm but can't bring
 * back a contradiction that was dropped here. On a tie, the stricter rule.
 */
import { readFile } from "node:fs/promises";
import { createNli } from "../../src/conflicts/nli.js";
import { createEmbedder } from "../../src/embedder.js";
import { round } from "./metrics.js";

const DIRECTIONS = {
  both: (forward, backward) => Math.min(forward, backward),
  mean: (forward, backward) => (forward + backward) / 2,
  either: (forward, backward) => Math.max(forward, backward),
};
const SIMILARITIES = [0.6, 0.5, 0.4, 0.3];
const CONTRADICTIONS = [0.95, 0.9, 0.8, 0.7, 0.6, 0.5];

const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);

async function scorePairs({ contradicting, compatible }) {
  const pairs = [...contradicting.map((p) => [...p, true]), ...compatible.map((p) => [...p, false])];
  const [nli, embedder] = [createNli(), createEmbedder()];
  const forward = await nli.score(pairs.map(([premise, hypothesis]) => ({ premise, hypothesis })));
  const backward = await nli.score(pairs.map(([hypothesis, premise]) => ({ premise, hypothesis })));
  const vectors = await embedder.embedTexts(pairs.flatMap(([a, b]) => [a, b]));
  return pairs.map(([, , isReal], i) => ({
    isReal,
    similarity: dot(vectors[2 * i], vectors[2 * i + 1]),
    forward: forward[i].contradiction,
    backward: backward[i].contradiction,
  }));
}

function rate(scored, { direction, similarity, contradiction }) {
  const reported = scored.filter(
    (s) => s.similarity >= similarity && DIRECTIONS[direction](s.forward, s.backward) >= contradiction,
  );
  const right = reported.filter((s) => s.isReal).length;
  const recall = right / scored.filter((s) => s.isReal).length;
  const precision = reported.length === 0 ? 0 : right / reported.length;
  const f2 = right === 0 ? 0 : (5 * precision * recall) / (4 * precision + recall);
  return { direction, similarity, contradiction, recall: round(recall), precision: round(precision), f2: round(f2) };
}

const scored = await scorePairs(JSON.parse(await readFile(new URL("conflictPairs.json", import.meta.url), "utf8")));
// Strictest first and a stable sort, so ties go to the stricter rule.
const rules = SIMILARITIES.flatMap((similarity) =>
  Object.keys(DIRECTIONS).flatMap((direction) =>
    CONTRADICTIONS.map((contradiction) => rate(scored, { direction, similarity, contradiction })),
  ),
);
console.table([...rules].sort((a, b) => b.f2 - a.f2).slice(0, 12));
