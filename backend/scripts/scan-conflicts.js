import "dotenv/config";
import { loadConfig } from "../src/config.js";
import { createNli } from "../src/conflicts/nli.js";
import { scanConflicts } from "../src/conflicts/scan.js";
import { createContext } from "../src/context.js";
import { migrate } from "../src/db/migrate.js";

/** Nightly: look for contradicting documents in the configured database. */
async function main() {
  const ctx = await createContext(loadConfig());
  try {
    await migrate(ctx.db);
    const { errors, ...result } = await scanConflicts(ctx, { nli: createNli() });
    console.log(`[conflicts] ${JSON.stringify({ ...result, errors: errors.length })}`);
    if (!ctx.llm.isConfigured()) {
      console.log("[conflicts] No LLM key is set, so new findings are candidates and none were confirmed.");
    }
  } finally {
    await ctx.db.close();
  }
}

try {
  await main();
} catch (err) {
  console.error(`[conflicts] scan failed: ${err.message}`);
  process.exitCode = 1;
}
