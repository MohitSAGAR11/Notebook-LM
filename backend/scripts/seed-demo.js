import "dotenv/config";
import { loadConfig } from "../src/config.js";
import { createContext } from "../src/context.js";
import { migrate } from "../src/db/migrate.js";
import { seedDemo } from "../src/demo/seed.js";

/** Put the invented demo company into the configured database, or bring it up to date. */
async function main() {
  const ctx = await createContext(loadConfig());
  try {
    await migrate(ctx.db);
    const { stats } = await seedDemo(ctx);
    console.log(`[demo] ${JSON.stringify(stats)}`);
  } finally {
    await ctx.db.close();
  }
}

try {
  await main();
} catch (err) {
  console.error(`[demo] seeding failed: ${err.message}`);
  process.exitCode = 1;
}
