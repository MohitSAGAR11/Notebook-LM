import { fakeEmbed } from "./fakes.js";
import { toVector } from "../../src/db/client.js";

/** Direct inserts for tests that need rows without going through ingestion. */

export async function addSource(db, { connector = "upload", name = "Test source", config = {} } = {}) {
  const { rows } = await db.query(
    "insert into sources (connector, name, config) values ($1, $2, $3) returning *",
    [connector, name, JSON.stringify(config)],
  );
  return rows[0];
}

export async function addUser(db, { email, name = email, hostedDomain = null, personaKey = null, personaTitle = null }) {
  const { rows } = await db.query(
    "insert into users (email, name, hosted_domain, persona_key, persona_title) values ($1, $2, $3, $4, $5) returning *",
    [email, name, hostedDomain, personaKey, personaTitle],
  );
  return rows[0];
}

export async function addMember(db, { sourceId, email, principal }) {
  await db.query("insert into principal_members (source_id, member_email, principal) values ($1, $2, $3)", [
    sourceId,
    email,
    principal,
  ]);
}

let seq = 0;

/** @param {{ sourceId: string, title?: string, principals: string[], passages: string[] }} doc */
export async function addDocument(db, { sourceId, title = "Untitled", principals, passages, kind = "file", url = null }) {
  seq += 1;
  const { rows } = await db.query(
    `insert into documents (source_id, external_id, kind, title, url, content_hash, chunk_count, source_updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, now()) returning *`,
    [sourceId, `ext-${seq}`, kind, title, url, `hash-${seq}`, passages.length],
  );
  const document = rows[0];
  for (const principal of principals) {
    await db.query("insert into document_acl (document_id, principal) values ($1, $2)", [document.id, principal]);
  }
  const chunks = [];
  for (const [index, text] of passages.entries()) {
    const { rows: inserted } = await db.query(
      `insert into chunks (document_id, chunk_index, text, chunk_hash, embedding)
       values ($1, $2, $3, $4, $5::vector) returning id, chunk_index, text`,
      [document.id, index, text, `chunk-${seq}-${index}`, toVector(fakeEmbed(text))],
    );
    chunks.push(inserted[0]);
  }
  return { ...document, chunks };
}
