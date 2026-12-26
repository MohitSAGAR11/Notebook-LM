import "dotenv/config";
import { loadConfig } from "../src/config.js";
import { syncDueSources } from "../src/connectors/sync.js";
import { createContext } from "../src/context.js";
import { migrate } from "../src/db/migrate.js";

/** Sync every connected source once: `npm run sync`. Exits with 1 if any of them failed. */
const ctx = await createContext(loadConfig());
try {
  await migrate(ctx.db);
  const sources = await syncDueSources(ctx);
  if (sources.length === 0) console.log("Nothing is connected yet, or everything is being synced already.");
  for (const { connector, name, status, lastError, stats } of sources) {
    const counts = ["added", "updated", "removed", "unchanged", "failed"].map((key) => `${stats?.[key] ?? 0} ${key}`);
    console.log(`${connector} "${name}": ${status === "error" ? "failed" : counts.join(", ")}${lastError ? `. ${lastError}` : ""}`);
  }
  if (sources.some((source) => source.status === "error")) process.exitCode = 1;
} finally {
  await ctx.db.close();
}
