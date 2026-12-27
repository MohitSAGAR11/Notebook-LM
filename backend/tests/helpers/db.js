import { randomBytes } from "node:crypto";
import { createDb } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";

/**
 * A fresh, migrated database for one test file.
 * TEST_DATABASE_URL (a pgvector server) gives each file its own database;
 * without it an in-memory PGlite is used, which is slower and heavier.
 */
export async function createTestDb() {
  const adminUrl = process.env.TEST_DATABASE_URL;
  if (!adminUrl) {
    const db = await createDb({});
    await migrate(db);
    return db;
  }

  const name = `t_${randomBytes(6).toString("hex")}`;
  const admin = await createDb({ databaseUrl: adminUrl });
  await admin.exec(`create database ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const db = await createDb({ databaseUrl: url.href });
  await migrate(db);
  return {
    ...db,
    close: async () => {
      await db.close();
      await admin.exec(`drop database ${name} with (force)`);
      await admin.close();
    },
  };
}

/** Empty every table between tests. */
export async function resetDb(db) {
  const { rows } = await db.query(
    "select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'",
  );
  await db.exec(`truncate ${rows.map((r) => `"${r.tablename}"`).join(", ")} restart identity cascade`);
}
