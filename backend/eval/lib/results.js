import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { round } from "./metrics.js";

const RESULTS_DIR = new URL("../results/", import.meta.url);

/**
 * Two changed answers in 50 questions. The quantized models round differently
 * on other CPUs, so a check on another machine can flip a close call.
 */
export const HIT_RATE_TOLERANCE = 0.04;
const CHECKED_METRICS = ["hitRate5", "hitRate5All", "givenRate", "givenRateAll"];

const run = promisify(execFile);
const fileName = (version, kind) => (kind === "conflicts" ? "conflicts.json" : `${version}-${kind}.json`);

/** `createdAt` is the only field that differs between identical runs, apart from measured latency. */
export async function buildResult({ version, kind, label, metrics, perQuestion = null }) {
  return { version, kind, label, createdAt: new Date().toISOString(), gitSha: await gitSha(), metrics, perQuestion };
}

/** The commit measured, marked when the working tree had other changes. Null outside a git checkout. */
async function gitSha() {
  const git = (...args) => run("git", args, { cwd: new URL("../../", import.meta.url) });
  try {
    const { stdout: sha } = await git("rev-parse", "--short", "HEAD");
    const { stdout: changes } = await git("status", "--porcelain", "--", "src", "eval/corpus", "eval/lib", "eval/v1");
    return changes.trim() ? `${sha.trim()}-dirty` : sha.trim();
  } catch (err) {
    console.warn(`[eval] no commit recorded: ${err.message.split("\n")[0]}`);
    return null;
  }
}

export async function writeResult(result, dir = RESULTS_DIR) {
  const url = new URL(fileName(result.version, result.kind), dir);
  await writeFile(url, `${JSON.stringify(result, null, 2)}\n`);
  return url;
}

/** The committed result, or null when there is none. */
export async function readResult(version, kind, dir = RESULTS_DIR) {
  try {
    return JSON.parse(await readFile(new URL(fileName(version, kind), dir), "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

/** @returns {string[]} what got worse; empty when the run is as good as the committed one */
export function findRegressions(committed, current) {
  if (!committed) return ["There is no committed result to compare with. Run without --check and commit the file."];
  const ids = (result) => result.perQuestion.map((q) => q.id).join(",");
  if (ids(committed) !== ids(current)) {
    return ["The questions changed, so the committed result can't be compared. Run without --check and commit the new file."];
  }
  const allowed = (key) => round(committed.metrics[key] - HIT_RATE_TOLERANCE); // rounded: 0.9 - 0.04 is not exactly 0.86
  return CHECKED_METRICS.filter((key) => current.metrics[key] < allowed(key)).map(
    (key) => `${key} fell from ${committed.metrics[key]} to ${current.metrics[key]} (allowed: ${HIT_RATE_TOLERANCE}).`,
  );
}
