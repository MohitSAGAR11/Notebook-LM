/**
 * Example rows for the knowledge gaps page. Demo visitors must never see what
 * other visitors typed, so they get these instead, marked as samples.
 */
const TIMES_ASKED = [9, 7, 6, 5, 4, 3, 3, 2, 2, 1];
const HOUR_MS = 60 * 60 * 1000;
const HOURS_BETWEEN_REPEATS = 37; // not a multiple of 24, so the times of day vary
const HOURS_BETWEEN_QUESTIONS = 5;

/**
 * @param {import("../db/client.js").Queryable} tx
 * @param {{ questions: { type: string, question: string }[], now: Date }} input
 */
export async function saveSampleGaps(tx, { questions, now }) {
  const wanted = questions
    .filter(({ type }) => type === "unanswerable")
    .map(({ question }, i) => ({ question, times: TIMES_ASKED[i % TIMES_ASKED.length] }));
  if (await isUpToDate(tx, wanted)) return;

  const rows = wanted.flatMap(({ question, times }, i) =>
    Array.from({ length: times }, (_, repeat) => ({ question, askedAt: askedAt(now, i, repeat) })),
  );
  await tx.query("delete from query_log where is_sample and is_demo");
  await tx.query(
    `insert into query_log (is_demo, is_sample, question, outcome, created_at)
     select true, true, r.question, 'refused', r.asked_at
     from unnest($1::text[], $2::timestamptz[]) as r (question, asked_at)`,
    [rows.map((row) => row.question), rows.map((row) => row.askedAt)],
  );
}

const askedAt = (now, questionIndex, repeat) => {
  const hoursAgo = 1 + questionIndex * HOURS_BETWEEN_QUESTIONS + repeat * HOURS_BETWEEN_REPEATS;
  return new Date(now.getTime() - hoursAgo * HOUR_MS).toISOString();
};

async function isUpToDate(tx, wanted) {
  const { rows } = await tx.query(
    "select question, count(*)::int as times from query_log where is_sample and is_demo group by question",
  );
  const stored = new Map(rows.map((row) => [row.question, row.times]));
  return stored.size === wanted.length && wanted.every(({ question, times }) => stored.get(question) === times);
}
