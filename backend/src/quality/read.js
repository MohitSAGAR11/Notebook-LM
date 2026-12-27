/** What the Quality and Gaps pages show. */
const MAX_GAPS = 50;
const VERSION_KINDS = ["retrieval", "answers"];

/**
 * The latest run of each version and kind. A run nobody made is missing or
 * null, never zero. Labels are passed on unchanged: they say what was measured.
 */
export async function qualityReport({ db, now }) {
  const { rows } = await db.query(
    `select distinct on (version, kind) version, kind, label, git_sha, metrics, created_at
     from eval_runs order by version, kind, created_at desc, id`,
  );
  const runs = rows.map((row) => ({
    version: row.version,
    kind: row.kind,
    label: row.label,
    createdAt: row.created_at,
    gitSha: row.git_sha,
    metrics: row.metrics,
  }));
  const latest = (kind) => runs.filter((run) => run.kind === kind).reduce(newest, null);
  return {
    versions: runs.filter((run) => VERSION_KINDS.includes(run.kind)),
    leak: latest("leak"),
    conflicts: latest("conflicts"),
    generatedAt: now().toISOString(),
  };
}

const newest = (best, run) => (best === null || run.createdAt > best.createdAt ? run : best);

/**
 * Questions the documents could not answer, grouped by wording. What someone
 * asked is private: demo visitors share a persona, so they only ever see the
 * sample rows, and an ordinary person only sees their own.
 * @param {{ user: { id: string, isDemo: boolean, isAdmin: boolean } }} reader
 */
export async function knowledgeGaps({ db }, { user }) {
  if (!user) throw new Error("Knowledge gaps need a signed-in user.");
  const { condition, params } = gapScope(user);
  const { rows } = await db.query(
    `select (array_agg(question order by created_at desc, id))[1] as question,
            count(*)::int as count, max(created_at) as last_asked_at
     from query_log
     where outcome = 'refused' and ${condition}
     group by trim(regexp_replace(lower(question), '[^[:alnum:]]+', ' ', 'g'))
     order by count desc, last_asked_at desc
     limit ${MAX_GAPS}`,
    params,
  );
  return {
    gaps: rows.map((row) => ({ question: row.question, count: row.count, lastAskedAt: row.last_asked_at })),
    isSample: user.isDemo,
  };
}

/** Demo comes first, so no other flag can widen what a visitor sees. */
function gapScope(user) {
  if (user.isDemo) return { condition: "is_sample", params: [] };
  if (user.isAdmin) return { condition: "not is_sample and not is_demo", params: [] };
  return { condition: "not is_sample and user_id = $1", params: [user.id] };
}
