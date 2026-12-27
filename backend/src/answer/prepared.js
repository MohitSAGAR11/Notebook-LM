import { createHash } from "node:crypto";
import { visibleTo } from "../auth/principals.js";

/**
 * Saved answers to the suggested demo questions, so visitors don't use up the
 * free model quota. The key covers the reader's exact principals and every
 * document they can see, including who else can see it. Any edit, new grant or
 * revocation changes the key, so an old answer simply stops being found.
 */
const FORMAT_VERSION = "1"; // raise it when the prompt or the saved shape changes

/**
 * @returns {Promise<string | null>} null unless a demo persona asks one of their suggested questions, word for word
 */
export async function preparedKey(ctx, { user, principals, question }, suggestionsFor) {
  if (!user.isDemo || !user.personaKey) return null;
  try {
    const suggestions = await suggestionsFor(user);
    if (!suggestions.some((item) => item.question === question)) return null;
    const fingerprint = await visibleCorpus(ctx, principals);
    const parts = [FORMAT_VERSION, [...principals].sort(), question, fingerprint];
    return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  } catch (err) {
    console.error(`[answer] prepared answers are off for this question: ${err.message}`);
    return null;
  }
}

async function visibleCorpus({ db }, principals) {
  const { rows } = await db.query(
    `select d.id, d.content_hash, d.chunk_count, d.title, d.url, d.source_updated_at,
            (select array_agg(g.principal order by g.principal) from document_acl g where g.document_id = d.id) as grants
     from documents d where ${visibleTo("d", "$1")} order by d.id`,
    [principals],
  );
  return rows.map((row) => Object.values(row));
}

/** @returns {Promise<object | null>} what savePrepared stored */
export async function readPrepared({ db }, key) {
  try {
    const { rows } = await db.query("select payload from prepared_answers where cache_key = $1", [key]);
    return rows[0]?.payload ?? null;
  } catch (err) {
    console.error(`[answer] could not read a prepared answer: ${err.message}`);
    return null;
  }
}

export async function savePrepared({ db }, key, payload) {
  try {
    await db.query(
      "insert into prepared_answers (cache_key, payload) values ($1, $2::jsonb) on conflict (cache_key) do nothing",
      [key, JSON.stringify(payload)],
    );
  } catch (err) {
    console.error(`[answer] could not save a prepared answer: ${err.message}`);
  }
}
