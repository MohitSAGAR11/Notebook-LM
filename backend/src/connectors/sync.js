import { randomUUID } from "node:crypto";
import { HttpError } from "../lib/errors.js";
import { syncDriveSource } from "./drive/syncDriveSource.js";
import { syncSlackSource } from "./slack/syncSlackSource.js";
import { getSource } from "./sources.js";

const SYNC_BY_CONNECTOR = Object.freeze({ drive: syncDriveSource, slack: syncSlackSource });

const LEASE_MS = 5 * 60_000; // how long a crashed run blocks the next one
const RENEW_MS = 60_000;
const DUE_SLACK_MS = 60_000; // timers and clocks are not exact
const MS_PER_MINUTE = 60_000;
const UNEXPECTED = "The sync stopped because of an unexpected error. The server log has the details.";

const conflict = (message, code) => new HttpError(409, message, { code });

/**
 * Sync one source and record how it went. A sync that fails is recorded on the
 * source, not thrown: read `status` and `lastError` of the result.
 * @param {object} ctx
 * @param {string} sourceId
 * @param {{ connectors?: Record<string, (ctx: object, source: object, options: object) => Promise<object>> }} [options]
 * @returns {Promise<object>} the source as the API shows it
 */
export async function syncSource(ctx, sourceId, { connectors = SYNC_BY_CONNECTOR } = {}) {
  const { connector } = await getSource(ctx, sourceId);
  const run = Object.hasOwn(connectors, connector) ? connectors[connector] : null;
  if (!run) throw conflict("This source isn't synced: its documents are stored here directly.", "not_syncable");

  const lease = await takeLease(ctx.db, sourceId);
  try {
    const stats = await run(ctx, lease.source, { checkpoint: lease.checkpoint });
    await lease.finish({ status: "idle", lastError: partialFailure(stats), stats });
  } catch (err) {
    console.error(`[sync] ${connector} source ${sourceId} failed: ${err.stack ?? err}`);
    await lease.finish({ status: "error", lastError: safeMessage(err), stats: err.stats });
  } finally {
    lease.stop();
  }
  return getSource(ctx, sourceId);
}

/**
 * Sync every connected source whose last good sync is older than `olderThanMs`,
 * one after another to keep memory low.
 * @returns {Promise<object[]>} the synced sources
 */
export async function syncDueSources(ctx, { olderThanMs = 0, connectors = SYNC_BY_CONNECTOR } = {}) {
  const { rows } = await ctx.db.query(
    `select id from sources
     where connector = any($1) and (last_synced_at is null or last_synced_at <= now() - $2 * interval '1 millisecond')
     order by last_synced_at nulls first`,
    [Object.keys(connectors), olderThanMs],
  );
  const synced = [];
  for (const { id } of rows) {
    try {
      synced.push(await syncSource(ctx, id, { connectors }));
    } catch (err) {
      // Removed meanwhile, or an admin just pressed "Sync now": neither is this run's problem.
      if (!(err instanceof HttpError) || err.status >= 500) throw err;
      console.warn(`[sync] source ${id} skipped: ${err.message}`);
    }
  }
  return synced;
}

/**
 * Keep connected sources up to date. The database is asked once at the start
 * and then once per interval, never more: polling would keep Neon's free
 * compute awake and use up its hours.
 * @returns {() => void} stops the schedule
 */
export function startSyncSchedule(ctx, options = {}) {
  const intervalMs = ctx.config.syncIntervalMinutes * MS_PER_MINUTE;
  if (intervalMs === 0) return () => {};

  const olderThanMs = Math.max(intervalMs - DUE_SLACK_MS, 0);
  let timer = null;
  let isStopped = false;
  const tick = async () => {
    try {
      await syncDueSources(ctx, { ...options, olderThanMs });
    } catch (err) {
      console.error(`[sync] scheduled run failed: ${err.message}`);
    }
    if (isStopped) return;
    // Counted from the end of a run, so runs never overlap.
    timer = setTimeout(tick, intervalMs);
    timer.unref();
  };
  tick();
  return () => {
    isStopped = true;
    clearTimeout(timer);
  };
}

/**
 * One run per source at a time, across processes too. The lease lives on the
 * source row and runs out by itself, so a crashed server doesn't block syncing.
 * It is part of last_sync_stats, which only this module writes.
 */
async function takeLease(db, sourceId) {
  const runId = randomUUID();
  let validUntil = Date.now() + LEASE_MS; // counted from before the query, so never later than the database's
  const { rows } = await db.query(
    `update sources set status = 'syncing', last_sync_stats = ${withLease("$2", "$3")}
     where id = $1 and (status <> 'syncing' or coalesce((last_sync_stats #>> '{lease,until}')::timestamptz, '-infinity') < now())
     returning *`,
    [sourceId, runId, LEASE_MS],
  );
  if (rows.length === 0) throw conflict("This source is already being synced.", "already_syncing");

  const renew = async () => {
    const startedAt = Date.now();
    const { rowCount } = await db.query(
      `update sources set last_sync_stats = ${withLease("$2", "$3")}
       where id = $1 and last_sync_stats #>> '{lease,runId}' = $2`,
      [sourceId, runId, LEASE_MS],
    );
    validUntil = rowCount > 0 ? startedAt + LEASE_MS : 0;
  };
  const timer = setInterval(() => {
    renew().catch((err) => console.error(`[sync] couldn't renew the lease on ${sourceId}: ${err.message}`));
  }, RENEW_MS);
  timer.unref();

  return {
    source: rows[0],
    /**
     * Throws once another run may have started. Without this, a server that was
     * paused mid-run could wake up and write back permissions that are out of date.
     */
    checkpoint() {
      if (Date.now() >= validUntil) throw conflict("This sync was stopped because it lost its turn.", "lease_lost");
    },
    stop: () => clearInterval(timer),
    finish: (result) => recordResult(db, sourceId, runId, result),
  };
}

/** Does nothing when another run holds the lease: its result is the one that counts. */
async function recordResult(db, sourceId, runId, { status, lastError, stats }) {
  await db.query(
    `update sources set status = $3, last_error = $4,
       last_synced_at = case when $3 = 'idle' then now() else last_synced_at end,
       last_sync_stats = coalesce($5::jsonb, last_sync_stats - 'lease')
     where id = $1 and last_sync_stats #>> '{lease,runId}' = $2`,
    [sourceId, runId, status, lastError, stats ? JSON.stringify(stats) : null],
  );
}

const withLease = (runId, ms) =>
  `coalesce(last_sync_stats, '{}') || jsonb_build_object('lease',
     jsonb_build_object('runId', ${runId}::text, 'until', now() + ${ms} * interval '1 millisecond'))`;

/** What to tell the admin when the sync worked but not for everything. */
function partialFailure(stats) {
  const folders = stats?.unreadableFolders ?? 0;
  const files = stats?.failed ?? 0;
  const problems = [
    folders > 0 &&
      `${count(folders, "folder")} couldn't be opened, so only admins can see ${folders === 1 ? "its" : "their"} files until a sync works again.`,
    files > 0 && `${count(files, "file")} couldn't be read. ${stats.failures?.[0]?.reason ?? "The server log has the details."}`,
  ];
  return problems.filter(Boolean).join(" ") || null;
}

const count = (n, noun) => (n === 1 ? `1 ${noun}` : `${n} ${noun}s`);

/** Our own errors are written for people. Anything else could hold internals, so it stays in the log. */
function safeMessage(err) {
  const isOurs = err instanceof HttpError || err.name === "SlackError" || err.stats !== undefined;
  return isOurs ? err.message : UNEXPECTED;
}
