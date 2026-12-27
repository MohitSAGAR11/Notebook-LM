import "dotenv/config";
import { queryLogWritten } from "./answer/queryLog.js";
import { createApp } from "./app.js";
import { startGuestCleanup } from "./auth/guests.js";
import { loadConfig } from "./config.js";
import { createContext } from "./context.js";
import { startSyncSchedule } from "./connectors/sync.js";
import { migrate } from "./db/migrate.js";
import { seedDemo } from "./demo/seed.js";
import { UPLOAD_LONGEST_MS } from "./documents/limits.js";
import { drainJobs } from "./jobs/drainJobs.js";
import { retryUntilDone } from "./lib/retry.js";
import { importEvalResults } from "./quality/importResults.js";

const KEEP_ALIVE_MS = 10 * 60 * 1000;
const SHUTDOWN_GRACE_MS = 10_000;
const CLOSE_IDLE_EVERY_MS = 500;
// Longer than Render's proxy keeps a connection. With Node's 5 seconds the proxy
// can send a request on a connection that is just being closed.
const KEEP_CONNECTION_MS = 120_000;
const DATABASE_RETRY_MS = [5_000, 15_000, 60_000, 5 * 60_000];

/** Run one startup step; a failure is logged and the server stays up. */
async function step(name, work) {
  const startedAt = Date.now();
  try {
    await work();
    console.log(`[start] ${name}: done in ${Date.now() - startedAt} ms`);
    return true;
  } catch (err) {
    console.error(`[start] ${name} failed: ${err.message}`);
    return false;
  }
}

/** Slow work that must not delay the first request. One at a time to keep memory flat. */
async function prepare(ctx) {
  await step("load embedder", () => ctx.embedder.warmUp());
  if (ctx.config.rerankEnabled) await step("load reranker", () => ctx.reranker.warmUp());
  if (ctx.config.demoMode) await step("seed demo company", () => seedDemo(ctx));
  await step("import quality results", () => importEvalResults(ctx));
  await step("finish leftover jobs", () => drainJobs(ctx));
}

/** Render's free server sleeps after 15 idle minutes. /api/health never touches the database. */
function keepAwake(url) {
  if (!url) return;
  setInterval(() => {
    fetch(`${url}/api/health`).catch((err) => console.warn(`[keep-alive] ${err.message}`));
  }, KEEP_ALIVE_MS).unref();
}

function stopCleanly(server, ctx) {
  const stop = (signal) => {
    console.log(`[stop] ${signal}`);
    setTimeout(() => process.exit(1), SHUTDOWN_GRACE_MS).unref();
    server.closeIdleConnections();
    server.close(async () => {
      await queryLogWritten();
      await ctx.db.close();
      process.exit(0);
    });
    // A connection that was busy a moment ago stays open for its next request, and close() waits for it.
    setInterval(() => server.closeIdleConnections(), CLOSE_IDLE_EVERY_MS).unref();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

async function main() {
  const config = loadConfig();
  const ctx = await createContext(config);
  const hasDatabase = ctx.db.kind !== "none";
  const setUpDatabase = () => step("migrate", () => migrate(ctx.db));
  const isReady = hasDatabase && (await setUpDatabase());

  const server = createApp(ctx).listen(config.port, () => {
    console.log(`[start] listening on ${config.port}, database: ${ctx.db.kind}, llm: ${ctx.llm.isConfigured()}`);
    if (!config.hasStableSessions) console.warn("[start] SESSION_SECRET isn't set: sessions end on restart.");
    if (!hasDatabase) console.warn("[start] DATABASE_URL isn't set: only /api/health and /api/config will work.");
    else if (!isReady) console.warn("[start] the database can't be reached yet, trying again.");
  });
  server.keepAliveTimeout = KEEP_CONNECTION_MS;
  server.headersTimeout = KEEP_CONNECTION_MS + 1_000;
  server.requestTimeout = UPLOAD_LONGEST_MS; // Node's 5 minutes would end an upload that waits in line
  keepAwake(config.externalUrl);
  stopCleanly(server, ctx);

  if (!hasDatabase) return;
  // Giving up here would leave a server that answers but never syncs, so people would keep access they lost.
  if (!isReady) await retryUntilDone(setUpDatabase, { delaysMs: DATABASE_RETRY_MS });
  startGuestCleanup(ctx); // before the slow steps: it is a promise to people
  await prepare(ctx);
  startSyncSchedule(ctx);
}

await main();
