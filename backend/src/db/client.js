import { unavailable } from "../lib/errors.js";

/**
 * @typedef {object} Queryable
 * @property {(sql: string, params?: unknown[]) => Promise<{ rows: any[], rowCount: number }>} query
 * @property {(sql: string) => Promise<void>} exec run several statements, no parameters
 *
 * @typedef {Queryable & {
 *   kind: "postgres" | "pglite" | "none",
 *   tx: <T>(work: (tx: Queryable) => Promise<T>) => Promise<T>,
 *   close: () => Promise<void>,
 * }} Db
 */

const POOL_MAX = 5;
const IDLE_TIMEOUT_MS = 10_000; // let Neon's free compute go back to sleep
const CONNECT_TIMEOUT_MS = 15_000; // Neon takes a moment to wake up

/**
 * Postgres when a URL is given, otherwise an embedded Postgres (PGlite) for
 * local work. PGlite peaks above 1 GB, so production never falls back to it.
 * @param {{ databaseUrl?: string, pgliteDir?: string, isProduction?: boolean }} config
 * @returns {Promise<Db>}
 */
export async function createDb({ databaseUrl, pgliteDir, isProduction = false }) {
  if (databaseUrl) return createPostgres(databaseUrl);
  if (isProduction) return createMissingDb();
  return createPglite(pgliteDir);
}

async function createPostgres(connectionString) {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({
    connectionString,
    max: POOL_MAX,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });
  // An idle client losing its connection (Neon sleeping) must not crash the server.
  pool.on("error", (err) => console.error(`[db] idle connection lost: ${err.message}`));

  const wrap = (runner) => ({
    query: async (sql, params = []) => {
      const { rows, rowCount } = await runner.query(sql, params);
      return { rows, rowCount: rowCount ?? 0 };
    },
    exec: async (sql) => void (await runner.query(sql)),
  });

  return {
    kind: "postgres",
    ...wrap(pool),
    async tx(work) {
      const client = await pool.connect();
      // The pool only listens to idle clients. Without this, a connection lost
      // during a transaction is an unhandled event and ends the process.
      let lost;
      const onError = (err) => {
        lost = err;
        console.error(`[db] connection lost during a transaction: ${err.message}`);
      };
      client.on("error", onError);
      try {
        await client.query("begin");
        const result = await work(wrap(client));
        await client.query("commit");
        return result;
      } catch (err) {
        await client.query("rollback").catch((e) => console.error(`[db] rollback failed: ${e.message}`));
        throw err;
      } finally {
        client.removeListener("error", onError);
        client.release(lost); // with an error the pool throws the connection away
      }
    },
    close: () => pool.end(),
  };
}

async function createPglite(dataDir) {
  const [{ PGlite }, { vector }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("@electric-sql/pglite-pgvector"),
  ]);
  const lite = await PGlite.create({ dataDir, extensions: { vector } });
  const wrap = (runner) => ({
    query: async (sql, params = []) => {
      const { rows, affectedRows } = await runner.query(sql, params);
      return { rows, rowCount: affectedRows || rows.length };
    },
    exec: async (sql) => void (await runner.exec(sql)),
  });
  return {
    kind: "pglite",
    ...wrap(lite),
    tx: (work) => lite.transaction((tx) => work(wrap(tx))),
    close: () => lite.close(),
  };
}

/** Keeps the server (and /api/health) up when production has no database. */
function createMissingDb() {
  const fail = async () => {
    throw unavailable("This server has no database yet. Set DATABASE_URL to finish the setup.", {
      code: "database_missing",
    });
  };
  return { kind: "none", query: fail, exec: fail, tx: fail, close: async () => {} };
}

/** Format an embedding for a `$n::vector` parameter. @param {number[]} values */
export const toVector = (values) => `[${values.join(",")}]`;
