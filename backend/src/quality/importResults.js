import { readdir, readFile } from "node:fs/promises";
import { z } from "zod";

const RESULTS_DIR = new URL("../../eval/results/", import.meta.url);

export const EvalResultSchema = z.object({
  version: z.enum(["v1", "v2", "v2-small"]),
  kind: z.enum(["retrieval", "answers", "leak", "conflicts"]),
  label: z.string().min(1),
  createdAt: z.iso.datetime(),
  gitSha: z.string().nullable(),
  metrics: z.record(z.string(), z.unknown()),
  perQuestion: z.array(z.unknown()).nullish(),
});

/**
 * Load the results committed in eval/results/ into eval_runs. Safe to run on
 * every start: a run is identified by version, kind and time. A file that
 * doesn't fit is logged and skipped, so it can't hide the good ones.
 * @returns {Promise<{ imported: number, skipped: number }>}
 */
export async function importEvalResults({ db }, { dir = RESULTS_DIR } = {}) {
  const names = (await readdir(dir)).filter((name) => name.endsWith(".json")).sort();
  let imported = 0;
  let skipped = 0;
  for (const name of names) {
    const result = await readResult(new URL(name, dir), name);
    if (result) imported += await saveEvalRun(db, result);
    else skipped += 1;
  }
  return { imported, skipped };
}

async function readResult(url, name) {
  try {
    return EvalResultSchema.parse(JSON.parse(await readFile(url, "utf8")));
  } catch (err) {
    console.warn(`[quality] ${name} was not imported: ${err.message}`);
    return null;
  }
}

/** Add one run unless it is already there. @returns {Promise<number>} rows added */
export async function saveEvalRun(db, { version, kind, label, createdAt, gitSha, metrics, perQuestion }) {
  const { rowCount } = await db.query(
    `insert into eval_runs (version, kind, label, git_sha, metrics, per_question, created_at)
     select $1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::timestamptz
     where not exists (select 1 from eval_runs where version = $1 and kind = $2 and created_at = $7::timestamptz)`,
    [version, kind, label, gitSha, JSON.stringify(metrics), perQuestion ? JSON.stringify(perQuestion) : null, createdAt],
  );
  return rowCount;
}
