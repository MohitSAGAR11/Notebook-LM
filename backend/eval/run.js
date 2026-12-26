import "dotenv/config";
import { parseArgs } from "node:util";
import { z } from "zod";

const USAGE = `Usage: npm run eval -- <what> [options]

What to measure:
  --retrieval            hit rate and MRR, no LLM. v1 and v2 unless --version is given
  --leak                 every persona asks every question; exits 1 on any leak
  --conflicts            the contradiction scan's local stage against the planted contradictions
  --answers              faithfulness and refusals. Needs an LLM

Options:
  --version v1|v2        for --retrieval
  --no-rerank            for --retrieval: v2 without the reranker, as the free server runs it (v2-small)
  --check                compare with the committed result instead of replacing it; exits 1 when it is worse.
                         With --retrieval it checks v2 with and without the reranker
  --limit N              for --answers: only N questions, spread over the question types
  --save                 add the result to eval_runs in DATABASE_URL instead of writing a file

Runs in a throwaway database: TEST_DATABASE_URL, or in memory.`;

const OptionsSchema = z
  .object({
    retrieval: z.boolean().default(false),
    leak: z.boolean().default(false),
    conflicts: z.boolean().default(false),
    answers: z.boolean().default(false),
    version: z.enum(["v1", "v2"]).optional(),
    "no-rerank": z.boolean().default(false),
    check: z.boolean().default(false),
    save: z.boolean().default(false),
    limit: z.coerce.number().int().positive().optional(),
  })
  .refine((o) => !o["no-rerank"] || (o.retrieval && o.version !== "v1"), {
    message: "--no-rerank is for --retrieval, and v1 has no reranker.",
  })
  .refine((o) => !(o.check && o.save), { message: "Use --check or --save, not both." })
  .refine((o) => !o.save || Boolean(process.env.DATABASE_URL), { message: "--save needs DATABASE_URL." });

function readOptions() {
  const text = { type: "string" };
  const flag = { type: "boolean" };
  const { values } = parseArgs({
    options: {
      retrieval: flag, leak: flag, conflicts: flag, answers: flag,
      version: text, "no-rerank": flag, check: flag, save: flag, limit: text,
    },
  });
  const parsed = OptionsSchema.safeParse(values);
  if (!parsed.success) throw new Error(parsed.error.issues.map((issue) => issue.message).join(" "));
  const { "no-rerank": noRerank, ...options } = parsed.data;
  return { ...options, noRerank };
}

async function main() {
  const options = readOptions();
  const wanted = ["retrieval", "leak", "conflicts", "answers"].filter((name) => options[name]);
  if (wanted.length === 0) {
    console.log(USAGE);
    return 1;
  }
  const commands = await import("./lib/commands.js");
  const run = {
    retrieval: commands.evaluateRetrieval,
    leak: commands.evaluateLeaks,
    conflicts: commands.evaluateConflicts,
    answers: commands.evaluateAnswers,
  };
  let exitCode = 0;
  for (const name of wanted) exitCode = Math.max(exitCode, await run[name](options));
  return exitCode;
}

try {
  process.exitCode = await main();
} catch (err) {
  console.error(`[eval] ${err.message}`);
  process.exitCode = 1;
}
