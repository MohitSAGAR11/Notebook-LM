/**
 * Every document an answer may have drawn on. A model can repeat a passage in
 * its own words without citing it, so the citations alone don't say what a
 * draft reveals: each passage the model was given counts.
 * @param {object} ctx
 * @param {{ citations: object[], trace: { candidates: object[] } }} response from answerQuestion
 * @returns {Promise<{ documentIds: string[], isComplete: boolean }>} isComplete is false when a
 *   passage is gone, so nobody can say any more which document it came from
 */
export async function documentsSentToModel(ctx, { citations, trace }) {
  const chunkIds = [...new Set(trace.candidates.filter((c) => c.isUsed).map((c) => c.chunkId))];
  const { rows } = await ctx.db.query("select id, document_id from chunks where id = any($1::uuid[])", [chunkIds]);
  return {
    documentIds: [...new Set([...citations.map((c) => c.documentId), ...rows.map((row) => row.document_id)])],
    isComplete: rows.length === chunkIds.length,
  };
}
