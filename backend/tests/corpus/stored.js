import { principalsForEmail, visibleTo } from "../../src/auth/principals.js";

const TABLES = ["sources", "users", "principal_members", "documents", "document_acl", "chunks", "conflicts", "query_log"];

/** Every row of every table the seed may write, as sorted text. */
export async function snapshot(db) {
  const tables = {};
  for (const table of TABLES) {
    const { rows } = await db.query(`select to_jsonb(t) as row from ${table} t`);
    tables[table] = rows.map(({ row }) => JSON.stringify(row)).sort();
  }
  return tables;
}

export const count = async (db, sql, params = []) => (await db.query(sql, params)).rows[0].n;

/** Ids of the documents the app shows this person. */
export async function visibleIds(ctx, email) {
  const principals = await principalsForEmail(ctx, email);
  const { rows } = await ctx.db.query(
    `select d.external_id as id from documents d where ${visibleTo("d", "$1")}`,
    [principals],
  );
  return rows.map((row) => row.id).sort();
}
