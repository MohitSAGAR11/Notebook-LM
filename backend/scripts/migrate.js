import "dotenv/config";
import { loadConfig } from "../src/config.js";
import { createDb } from "../src/db/client.js";
import { migrate } from "../src/db/migrate.js";

const db = await createDb(loadConfig());
try {
  const applied = await migrate(db);
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Nothing to apply.");
} finally {
  await db.close();
}
