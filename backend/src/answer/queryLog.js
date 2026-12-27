const pending = new Set();

/**
 * Record a question for the quality page and the knowledge gaps report, without
 * making the reader wait for it. A failure is logged and never reaches them.
 * @param {{ db: import("../db/client.js").Queryable }} ctx
 */
export function logQuery(ctx, entry) {
  const write = writeLog(ctx, entry).finally(() => pending.delete(write));
  pending.add(write);
}

/** Resolves once every question logged so far is written, or has failed. */
export async function queryLogWritten() {
  await Promise.all(pending);
}

async function writeLog({ db }, entry) {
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
