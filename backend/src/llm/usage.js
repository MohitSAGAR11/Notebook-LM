/**
 * Counts requests per provider, model and UTC day, so the app stops before a
 * provider's free limit instead of running into it. Counting is a courtesy:
 * when the database is down it is logged and the request goes ahead.
 * @param {{ db: import("../db/client.js").Queryable, now: () => Date }} deps
 */
export function createUsage({ db, now }) {
  const today = () => now().toISOString().slice(0, 10);

  async function hasBudget({ name, dailyLimit }) {
    if (dailyLimit === undefined) return true;
    if (dailyLimit === 0) return false; // switched off in config
    try {
      const { rows } = await db.query(
        "select coalesce(sum(requests), 0)::int as used from llm_usage where provider = $1 and day = $2",
        [name, today()],
      );
      return rows[0].used < dailyLimit;
    } catch (err) {
      console.error(`[llm] could not read usage for ${name}: ${err.message}`);
      return true;
    }
  }

  async function add({ name, model }, { requests, failures }) {
    try {
      await db.query(
        `insert into llm_usage (provider, model, day, requests, failures) values ($1, $2, $3, $4, $5)
         on conflict (provider, model, day) do update
         set requests = llm_usage.requests + excluded.requests, failures = llm_usage.failures + excluded.failures`,
        [name, model, today(), requests, failures],
      );
    } catch (err) {
      console.error(`[llm] could not count usage for ${name}: ${err.message}`);
    }
  }

  return {
    hasBudget,
    // Counted before sending: providers count failed attempts too.
    countRequest: (entry) => add(entry, { requests: 1, failures: 0 }),
    countFailure: (entry) => add(entry, { requests: 0, failures: 1 }),
  };
}
