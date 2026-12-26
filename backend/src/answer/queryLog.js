/**
 * Record a question for the quality page and the knowledge gaps report.
 * Never throws: a person's answer matters more than the log line.
 * @param {{ db: import("../db/client.js").Queryable }} ctx
 */
export async function logQuery({ db }, entry) {
  try {
    await db.query(
      `insert into query_log
         (id, user_id, is_demo, question, rewritten, outcome, top_score, llm_calls, timings, cited_document_ids)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::uuid[])`,
      [
        entry.id,
        entry.user.id,
        Boolean(entry.user.isDemo),
        entry.question,
        entry.rewritten ?? null,
        entry.outcome,
        entry.topScore ?? null,
        entry.llmCalls,
        JSON.stringify(entry.timings),
        entry.citedDocumentIds ?? [],
      ],
    );
  } catch (err) {
    console.error(`[answer] could not log a question: ${err.message}`);
  }
}
