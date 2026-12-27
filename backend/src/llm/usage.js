/**
 * Counts requests per provider, model and UTC day in the database, so limits
 * survive a restart and hold across servers. Visitors can be anybody and
 * share one quota with everyone, so together they get only part of it.
 */
export const DEFAULT_VISITOR_SHARE_PERCENT = 60;

const LOCK_CLASS = 728_118; // arbitrary, shared by every instance of this app
const VISITOR_PREFIX = "visitor:"; // their requests get their own row, which the full limit counts too

const UNDEFINED_FUNCTION = "42883"; // PostgreSQL's error code

const rowName = (model, isVisitor) => (isVisitor ? `${VISITOR_PREFIX}${model}` : model);

const ADD = `
  insert into llm_usage (provider, model, day, requests, failures) values ($1, $2, $3, $4, $5)
  on conflict (provider, model, day) do update
  set requests = llm_usage.requests + excluded.requests, failures = llm_usage.failures + excluded.failures`;

/**
 * @param {{ db: import("../db/client.js").Db, now: () => Date, visitorSharePercent?: number }} deps
 */
export function createUsage({ db, now, visitorSharePercent = DEFAULT_VISITOR_SHARE_PERCENT }) {
  const today = () => now().toISOString().slice(0, 10);

  /**
   * Check and count in one step under a lock, so requests that arrive together can't all see the last free place.
   * The database does all of it (db/migrations/003), because it can be far away.
   */
  async function takePlace({ name, model, dailyLimit }, isVisitor) {
    const hasLimit = dailyLimit !== undefined;
    const visitorLimit = hasLimit && isVisitor ? Math.floor((dailyLimit * visitorSharePercent) / 100) : null;
    const { rows } = await db.query("select reserve_llm_request($1, $2, $3, $4, $5, $6, $7) as outcome", [
      LOCK_CLASS, name, rowName(model, isVisitor), today(), VISITOR_PREFIX, hasLimit ? dailyLimit : null, visitorLimit,
    ]);
    return rows[0].outcome;
  }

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
      // An uncounted visitor could eat into what is kept for the company's own people. And until the
      // migration has run, nothing is counted for anyone, so there would be no limit at all.
      return isVisitor || err.code === UNDEFINED_FUNCTION ? "not_counted" : "ok";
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
