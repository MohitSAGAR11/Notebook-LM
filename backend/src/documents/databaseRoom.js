// In a full database nobody could even sign in, so uploads stop before that.
const FULL_AT = 0.9;
// Nobody knows who a guest is, and people with an account should still find room.
const FULL_FOR_GUESTS_AT = 0.6;
// What an ordinary passage takes at most, of text written to take as much as it
// can. Those of a book take 3,100.
export const BYTES_PER_PASSAGE = 8_000;

/**
 * Whether the database has that much room left. Neon tells its limit as a
 * setting; on a server without that setting there is none to respect.
 * @param {import("../db/client.js").Queryable} db
 * @param {number} room as roomFor() counts it
 * @param {{ isGuest: boolean }} options
 */
export async function hasDatabaseRoom(db, room, { isGuest }) {
  const { rows } = await db.query(
    `select pg_database_size(current_database())::float8 as used,
            pg_size_bytes(current_setting('neon.max_cluster_size', true))::float8 as "limit"`,
  );
  const [{ used, limit }] = rows;
  if (!limit || limit < 0) return true;
  return used + room * BYTES_PER_PASSAGE <= limit * (isGuest ? FULL_FOR_GUESTS_AT : FULL_AT);
}
