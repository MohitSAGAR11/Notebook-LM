/**
 * Counts requests per provider, model and UTC day in the database, so limits
 * survive a restart and hold across servers. Visitors can be anybody and
 * share one quota with everyone, so together they get only part of it.
 */
export const DEFAULT_VISITOR_SHARE_PERCENT = 60;

const LOCK_CLASS = 728_118; // arbitrary, shared by every instance of this app
const VISITOR_PREFIX = "visitor:"; // their requests get their own row, which the full limit counts too

const rowName = (model, isVisitor) => (isVisitor ? `${VISITOR_PREFIX}${model}` : model);

const USED_TODAY = `
  select coalesce(sum(requests), 0)::int as total,
         coalesce(sum(requests) filter (where starts_with(model, $3)), 0)::int as visitors
  from llm_usage where provider = $1 and day = $2`;

const ADD = `
  insert into llm_usage (provider, model, day, requests, failures) values ($1, $2, $3, $4, $5)
  on conflict (provider, model, day) do update
  set requests = llm_usage.requests + excluded.requests, failures = llm_usage.failures + excluded.failures`;

/**
 * @param {{ db: import("../db/client.js").Db, now: () => Date, visitorSharePercent?: number }} deps
 */
export function createUsage({ db, now, visitorSharePercent = DEFAULT_VISITOR_SHARE_PERCENT }) {
  const today = () => now().toISOString().slice(0, 10);

  function refusalFor({ total, visitors }, { dailyLimit, isVisitor }) {
    if (total >= dailyLimit) return "limit_reached";
    if (isVisitor && visitors >= Math.floor((dailyLimit * visitorSharePercent) / 100)) return "visitor_share_used";
    return null;
  }

  /** Check and count in one step under a lock, so requests that arrive together can't all see the last free place. */
  const takePlace = ({ name, model, dailyLimit }, isVisitor) =>
    db.tx(async (tx) => {
      await tx.query("select pg_advisory_xact_lock($1, hashtext($2))", [LOCK_CLASS, name]);
      const { rows } = await tx.query(USED_TODAY, [name, today(), VISITOR_PREFIX]);
      const refusal = refusalFor(rows[0], { dailyLimit: dailyLimit ?? Infinity, isVisitor });
      if (refusal) return refusal;
      await tx.query(ADD, [name, rowName(model, isVisitor), today(), 1, 0]);
      return "ok";
    });

  /**
   * Take one request from today's quota, before sending it: providers count failed attempts too.
   * @returns {Promise<"ok" | "limit_reached" | "visitor_share_used" | "not_counted">}
   */
  async function reserve(entry, { isVisitor }) {
    if (entry.dailyLimit === 0) return "limit_reached"; // switched off in config
    try {
      return await takePlace(entry, isVisitor);
    } catch (err) {
      console.error(`[llm] could not count usage for ${entry.name}: ${err.message}`);
      // An uncounted visitor could eat into what is kept for the company's own people.
      return isVisitor ? "not_counted" : "ok";
    }
  }

  async function countFailure({ name, model }, { isVisitor }) {
    try {
      await db.query(ADD, [name, rowName(model, isVisitor), today(), 0, 1]);
    } catch (err) {
      console.error(`[llm] could not count a failure for ${name}: ${err.message}`);
    }
  }

  return { reserve, countFailure };
}
