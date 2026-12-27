import { readdir, readFile } from "node:fs/promises";

const MIGRATIONS_DIR = new URL("../../db/migrations/", import.meta.url);
const LOCK_ID = 728_116; // arbitrary, shared by every instance of this app

/**
 * Apply pending migrations in filename order, all or nothing.
 * @param {import("./client.js").Db} db
 * @returns {Promise<string[]>} names applied in this run
 */
export async function migrate(db) {
  const files = (await readdir(MIGRATIONS_DIR)).filter((name) => name.endsWith(".sql")).sort();
  return db.tx(async (tx) => {
    // Two instances booting together must not both run the same migration.
    await tx.query("select pg_advisory_xact_lock($1)", [LOCK_ID]);
    await tx.exec(
      "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    const { rows } = await tx.query("select name from schema_migrations");
    const done = new Set(rows.map((row) => row.name));
    const pending = files.filter((name) => !done.has(name));
    for (const name of pending) {
      await tx.exec(await readFile(new URL(name, MIGRATIONS_DIR), "utf8"));
      await tx.query("insert into schema_migrations (name) values ($1)", [name]);
    }
    return pending;
  });
}
