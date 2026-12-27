import { principalsForEmail } from "../../src/auth/principals.js";
import { toPublicUser } from "../../src/auth/users.js";
import { loadConfig } from "../../src/config.js";
import { createDb } from "../../src/db/client.js";
import { createEmbedder } from "../../src/embedder.js";
import { createLlm } from "../../src/llm/gateway.js";
import { buildChain } from "../../src/llm/providers.js";
import { saveEvalRun } from "../../src/quality/importResults.js";
import { loadCorpus, loadQuestions } from "../loadCorpus.js";
import { answersReport, conflictsReport, leakReport, retrievalReport } from "./report.js";
import { buildResult, findRegressions, readResult, writeResult } from "./results.js";
import { createScratch } from "./scratch.js";

/** Each command returns its exit code. Heavy modules load only when they are needed. */
/** @returns {string[]} what `--retrieval` measures with these options */
export function versionsFor({ version, noRerank, check }) {
  if (noRerank) return ["v2-small"];
  if (version) return [version];
  return check ? ["v2", "v2-small"] : ["v1", "v2"]; // v1 is frozen, so there is nothing to check
}

/** @param {{ version?: "v1" | "v2", noRerank?: boolean, check?: boolean, save?: boolean }} options */
export async function evaluateRetrieval(options) {
  const { LABELS, createSearch, retrievalMetrics, runRetrieval, toPerQuestion } = await import("./retrieval.js");
  const [corpus, questions] = [loadCorpus(), loadQuestions()];
  const versions = versionsFor(options);
  const { ctx, close } = versions.some((name) => name !== "v1") ? await createScratch(corpus) : inMemory();
  let exitCode = 0;
  try {
    for (const name of versions) {
      const search = await createSearch(name, ctx, corpus);
      const rows = await runRetrieval({ questions, personas: corpus.personas, search });
      const result = await buildResult({
        version: name,
        kind: "retrieval",
        label: LABELS[name],
        metrics: retrievalMetrics(name, rows),
        perQuestion: toPerQuestion(rows),
      });
      console.log(`\n${retrievalReport(result)}`);
      if (options.check) exitCode = Math.max(exitCode, reportCheck(await readResult(name, "retrieval"), result));
      else await publish(result, options);
    }
  } finally {
    await close();
  }
  return exitCode;
}

/** All v1 needs. It never had a database. */
const inMemory = () => ({ ctx: { embedder: createEmbedder() }, close: async () => {} });

function reportCheck(committed, result) {
  const problems = findRegressions(committed, result);
  console.log(problems.length === 0 ? "\nNo worse than the committed result." : `\nWorse than the committed result:\n${problems.map((p) => `- ${p}`).join("\n")}`);
  return problems.length === 0 ? 0 : 1;
}

export async function evaluateLeaks({ check, save }) {
  const { LEAK_LABEL, plantConflicts, runLeakTest } = await import("./leakRun.js");
  const { browseDocuments, createCitingLlm, showEverything } = await import("./surfaces.js");
  const corpus = loadCorpus();
  const questions = [...loadQuestions(), ...suggestedQuestions(corpus)];
  const { ctx, close } = await createScratch(corpus, { llm: createCitingLlm(), remembersScores: true });
  try {
    await plantConflicts(ctx, corpus);
    // Nothing is refused, so every question shows as much as the app ever could.
    const generous = { ...ctx, config: Object.freeze({ ...ctx.config, minRerankScore: -Infinity }) };
    const outcome = await runLeakTest(generous, { corpus, questions, show: showEverything, browse: browseDocuments });
    const result = await buildResult({ version: "v2", kind: "leak", label: LEAK_LABEL, metrics: outcome.metrics });
    console.log(`\n${leakReport(result, outcome)}`);
    if (!check) await publish(result, { save });
    return outcome.failures.length === 0 ? 0 : 1;
  } finally {
    await close();
  }
}

/** The demo's suggested questions have their own path: their answers are saved and served again. */
const suggestedQuestions = ({ suggestions }) =>
  [...new Set(Object.values(suggestions).flat().map(({ question }) => question))].map((question, i) => ({
    id: `suggested-${i + 1}`,
    question,
  }));

export async function evaluateConflicts({ save }) {
  const { CONFLICTS_LABEL, evaluateConflictScan } = await import("./conflictsEval.js");
  const { createNli } = await import("../../src/conflicts/nli.js");
  const corpus = loadCorpus();
  const { ctx, close } = await createScratch(corpus);
  try {
    const outcome = await evaluateConflictScan(ctx, { corpus, nli: createNli() });
    const result = await buildResult({ version: "v2", kind: "conflicts", label: CONFLICTS_LABEL, ...outcome });
    console.log(`\n${conflictsReport(result)}`);
    await publish(result, { save });
    return 0;
  } finally {
    await close();
  }
}

/**
 * @param {{ limit?: number, save?: boolean }} options
 * @param {{ scratch?: object, cache?: { dir?: URL, sleep?: Function } }} [replaced] in tests: fake local models and another cache
 */
export async function evaluateAnswers({ limit = Infinity, save }, { scratch = {}, cache = {} } = {}) {
  const config = loadConfig();
  const chain = buildChain(config);
  if (chain.length === 0) {
    console.log("No LLM is configured, so answers were not evaluated and no number was written. Set a provider key to run this.");
    return 0;
  }
  const { answersLabel, pickQuestions, runAnswers } = await import("./answers.js");
  const { createCachedLlm } = await import("./llmCache.js");
  const { answerQuestion } = await import("../../src/answer/answerQuestion.js");
  const [corpus, questions] = [loadCorpus(), loadQuestions()];
  const models = chain.map((entry) => `${entry.name}/${entry.model}`);
  const { ctx, close } = await createScratch(corpus, {
    ...scratch,
    llm: ({ db }) => createCachedLlm(createLlm({ config, db, now: () => new Date() }), { models, ...cache }),
  });
  try {
    if (save) await copyTodaysUsage(config, ctx.db);
    const chosen = pickQuestions(questions, limit);
    const ask = async ({ question, askAs }) => {
      const reader = await evaluationReader(ctx, corpus.personas.find((p) => p.key === askAs));
      return answerQuestion(ctx, { ...reader, question, history: [] });
    };
    const run = await runAnswers({ questions: chosen, llm: ctx.llm, ask });
    if (!run.isComplete) {
      console.log(`Stopped after ${run.done} of ${chosen.length} questions: ${run.reason}`);
      console.log("No number was written. The replies so far are cached, so run this again when the limit has reset.");
      return 0;
    }
    const result = await buildResult({
      version: "v2",
      kind: "answers",
      label: answersLabel(models),
      metrics: run.metrics,
      perQuestion: run.rows,
    });
    console.log(`\n${answersReport(result)}`);
    await publish(result, { save });
    return 0;
  } finally {
    await close();
  }
}

/**
 * Asks with a persona's own access but not as a demo visitor: visitors get only
 * part of the daily LLM limit, and may be served a saved answer. `personaKey`
 * stays, because it says that the documents are invented: any model may read them.
 */
export async function evaluationReader(ctx, { email }) {
  const { rows } = await ctx.db.query("select * from users where email = $1", [email]);
  return {
    user: { ...toPublicUser(ctx.config, rows[0]), isDemo: false, isAdmin: true },
    principals: await principalsForEmail(ctx, email),
  };
}

/** With --save the result becomes one new eval_runs row in DATABASE_URL. Otherwise it is written to eval/results/. */
async function publish(result, { save }) {
  if (!save) return console.log(`\nWritten to ${(await writeResult(result)).pathname.split("/").slice(-3).join("/")}`);
  await withProductionDb(loadConfig(), (db) => saveEvalRun(db, result));
  console.log("\nSaved to eval_runs.");
}

async function withProductionDb({ databaseUrl }, work) {
  const db = await createDb({ databaseUrl });
  try {
    return await work(db);
  } finally {
    await db.close();
  }
}

/** The free limits are shared with the live app, so start from what it already used today. Reads only. */
async function copyTodaysUsage(config, scratchDb) {
  const { rows } = await withProductionDb(config, (db) =>
    db.query("select provider, model, day::text, requests, failures from llm_usage where day = $1", [new Date().toISOString().slice(0, 10)]),
  );
  for (const row of rows) {
    await scratchDb.query("insert into llm_usage (provider, model, day, requests, failures) values ($1, $2, $3, $4, $5)", [
      row.provider, row.model, row.day, row.requests, row.failures,
    ]);
  }
}
