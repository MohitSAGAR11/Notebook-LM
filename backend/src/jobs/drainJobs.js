import { processSlackJob } from "../connectors/slack/processSlackJob.js";

const HANDLERS = Object.freeze({ slack_event: processSlackJob });
const RETRY_DELAYS_MS = Object.freeze([5_000, 60_000]); // so three tries in all
const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
const MAX_ERROR_CHARS = 300;
const KEEP_FINISHED_DAYS = 30;

/** One worker per ctx, so jobs run in the order they arrived. */
const workers = new WeakMap();

/**
 * Store a job once. The same `dedupeKey` again is ignored.
 * @param {{ kind: keyof typeof HANDLERS, dedupeKey: string, payload: object }} job
 * @returns {Promise<{ isNew: boolean }>}
 */
export async function addJob(ctx, { kind, dedupeKey, payload }) {
  const { rows } = await ctx.db.query(
    "insert into jobs (kind, dedupe_key, payload) values ($1, $2, $3) on conflict (dedupe_key) do nothing returning id",
    [kind, dedupeKey, JSON.stringify(payload)],
  );
  return { isNew: rows.length > 0 };
}

/**
 * Work through the queued jobs, then stop. Called once at startup and after
 * each new job. There is no polling, so the free database can go to sleep;
 * only a failed job or a lost database sets a timer.
 * @returns {Promise<{ done: number, failed: number, retrying: number }>}
 */
export function drainJobs(ctx) {
  const worker = workers.get(ctx) ?? { isWanted: false, running: null, hasStarted: false, waiting: new Set(), restart: null };
  workers.set(ctx, worker);
  worker.isWanted = true;
  worker.running ??= run(ctx, worker);
  return worker.running;
}

async function run(ctx, worker) {
  const totals = { done: 0, failed: 0, retrying: 0 };
  try {
    if (!worker.hasStarted) await recover(ctx);
    worker.hasStarted = true;
    // A job stored while the last one was finishing sets isWanted again.
    while (worker.isWanted) {
      worker.isWanted = false;
      for (let job = await claim(ctx, worker); job; job = await claim(ctx, worker)) {
        totals[await perform(ctx, worker, job)] += 1;
      }
    }
    return totals;
  } catch (err) {
    // The database went away, and the job in hand is still marked "running": start over like a new server.
    worker.hasStarted = false;
    tryAgainLater(ctx, worker);
    throw err;
  } finally {
    worker.running = null;
  }
}

/** Jobs left "running" by a server that stopped, and old finished ones. */
async function recover(ctx) {
  await ctx.db.query(
    `update jobs set status = case when attempts >= $1 then 'failed' else 'queued' end,
       last_error = 'The server stopped while this was running.',
       finished_at = case when attempts >= $1 then now() end
     where status = 'running'`,
    [MAX_ATTEMPTS],
  );
  await ctx.db.query("delete from jobs where finished_at < now() - make_interval(days => $1)", [KEEP_FINISHED_DAYS]);
}

async function claim(ctx, worker) {
  const { rows } = await ctx.db.query(
    `update jobs set status = 'running', attempts = attempts + 1
     where id = (select id from jobs where status = 'queued' and id <> all($1::bigint[])
                 order by id limit 1 for update skip locked)
     returning id, kind, payload, attempts`,
    [[...worker.waiting]],
  );
  return rows[0] ?? null;
}

/** @returns {Promise<"done" | "failed" | "retrying">} */
async function perform(ctx, worker, job) {
  try {
    const handler = HANDLERS[job.kind];
    if (!handler) throw new Error(`There is no handler for "${job.kind}" jobs.`);
    await handler(ctx, job);
  } catch (err) {
    return giveBack(ctx, worker, job, err);
  }
  await ctx.db.query("update jobs set status = 'done', last_error = null, finished_at = now() where id = $1", [job.id]);
  return "done";
}

async function giveBack(ctx, worker, job, err) {
  const isLast = job.attempts >= MAX_ATTEMPTS;
  const reason = String(err.message).slice(0, MAX_ERROR_CHARS);
  console.error(`[jobs] ${job.kind} ${job.id}, try ${job.attempts} of ${MAX_ATTEMPTS}: ${reason}`);
  await ctx.db.query(
    "update jobs set status = $2, last_error = $3, finished_at = case when $2 = 'failed' then now() end where id = $1",
    [job.id, isLast ? "failed" : "queued", reason],
  );
  if (isLast) return "failed";
  retryLater(ctx, worker, job);
  return "retrying";
}

const delaysOf = (ctx) => ctx.jobRetryDelaysMs ?? RETRY_DELAYS_MS;

function drainAfter(ctx, delay, prepare) {
  const timer = setTimeout(() => {
    prepare();
    drainJobs(ctx).catch((err) => console.error(`[jobs] couldn't retry: ${err.message}`));
  }, delay);
  timer.unref();
  return timer;
}

function retryLater(ctx, worker, job) {
  worker.waiting.add(job.id);
  drainAfter(ctx, delaysOf(ctx)[job.attempts - 1], () => worker.waiting.delete(job.id));
}

/** One timer at most, however many events arrive while the database is away. */
function tryAgainLater(ctx, worker) {
  worker.restart ??= drainAfter(ctx, delaysOf(ctx).at(-1), () => {
    worker.restart = null;
  });
}
