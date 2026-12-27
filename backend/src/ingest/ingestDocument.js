import { z } from "zod";
import { normalizeEmail } from "../auth/principals.js";
import { notFound, parseInput } from "../lib/errors.js";
import { textToEmbed } from "../shared/passages.js";
import { chunkSections } from "./chunker.js";
import { applyChunkPlan, findDocument, replaceGrants, storedChunks, upsertDocument } from "./documentStore.js";
import { planChunks } from "./planChunks.js";

const ADMIN_ONLY = Object.freeze(["admin"]);

const AccessSchema = z.object({
  principals: z.array(z.string().min(1)), // may be empty: then nobody sees the document
  status: z.enum(["ok", "unreadable"]),
  note: z.string().nullish(),
});

const DocumentSchema = z.object({
  sourceId: z.uuid(),
  externalId: z.string().min(1),
  kind: z.enum(["file", "thread"]),
  title: z.string().transform((title) => title.replace(/\u0000/g, "").trim() || "Untitled"),
  url: z.string().nullish(),
  mimeType: z.string().nullish(),
  ownerEmail: z.string().nullish().transform(normalizeEmail),
  sections: z
    .array(z.object({ heading: z.string().nullish(), page: z.number().int().positive().nullish(), text: z.string() }))
    .default([]),
  contentHash: z.string().min(1),
  sourceUpdatedAt: z.union([z.date(), z.string()]).nullish(),
  metadata: z.record(z.string(), z.unknown()).default({}),
  access: AccessSchema,
});

/** Rolls the transaction back when another writer changed the document while we were embedding. */
class DocumentChanged extends Error {}

/**
 * Store a document, its passages and its permissions together, so it is never
 * searchable with the wrong permissions. Embedding is slow, so it runs before
 * the transaction; inside it, the plan is made again from what is stored then.
 * @param {object} ctx
 * @param {z.input<typeof DocumentSchema>} input see docs/ARCHITECTURE.md
 * @param {{ chunks?: ReturnType<typeof chunkSections>, vectors?: Map<string, ArrayLike<number>> | null }} [ready]
 *   passages that are cut already, instead of `sections`, and vectors by chunk hash for those that have one
 * @returns {Promise<{ documentId: string, changed: boolean, embedded: number, kept: number, removed: number }>}
 */
export async function ingestDocument(ctx, input, { chunks, vectors } = {}) {
  const doc = parseInput(DocumentSchema, input);
  const job = {
    doc,
    access: resolveAccess(doc.access),
    chunks: chunks ?? chunkSections(doc.sections),
    vectors: new Map(vectors), // by chunk hash
    given: vectors?.size ?? 0,
  };
  try {
    return await embedAndSave(ctx, job, await chunksNotStored(ctx.db, job));
  } catch (err) {
    if (!(err instanceof DocumentChanged)) throw err;
    // With every passage embedded, no other writer can leave this one short again.
    return embedAndSave(ctx, job, job.chunks);
  }
}

/** Replace who can see a document. @param {{ documentId: string, access: z.input<typeof AccessSchema> }} input */
export async function setDocumentAccess(ctx, { documentId, access: rawAccess }) {
  const access = resolveAccess(parseInput(AccessSchema, rawAccess));
  await ctx.db.tx(async (tx) => {
    const { rows } = await tx.query(
      "update documents set acl_status = $2, acl_note = $3, acl_checked_at = now() where id = $1 returning id",
      [documentId, access.status, access.note],
    );
    if (rows.length === 0) throw notFound("That document no longer exists.");
    await replaceGrants(tx, documentId, access.principals);
  });
}

/** Delete a document; its passages, grants and conflicts go with it. @returns {Promise<{ removed: boolean }>} */
export async function removeDocument(ctx, { sourceId, externalId }) {
  const { rows } = await ctx.db.query(
    "delete from documents where source_id = $1 and external_id = $2 returning id",
    [sourceId, externalId],
  );
  return { removed: rows.length > 0 };
}

/** Fail closed: permissions we couldn't read mean admins only, whatever else was passed. */
function resolveAccess({ principals, status, note }) {
  return {
    status,
    note: note ?? null,
    principals: status === "ok" ? [...new Set(principals)] : [...ADMIN_ONLY],
  };
}

async function embedAndSave({ db, embedder }, job, chunks) {
  await addVectors(embedder, job.vectors, chunks);
  return db.tx((tx) => writeDocument(tx, job));
}

async function chunksNotStored(db, { doc, chunks }) {
  const existing = await findDocument(db, doc);
  if (!existing) return chunks;
  if (existing.contentHash === doc.contentHash) return [];
  return planChunks(await storedChunks(db, existing.id), chunks).added;
}

/** Embed each distinct passage once and add it to `vectors`. */
async function addVectors(embedder, vectors, chunks) {
  const distinct = new Map(chunks.filter((c) => !vectors.has(c.hash)).map((c) => [c.hash, textToEmbed(c)]));
  if (distinct.size === 0) return;
  const embedded = await embedder.embedTexts([...distinct.values()]);
  if (embedded.length !== distinct.size) {
    throw new Error(`The embedder returned ${embedded.length} vectors for ${distinct.size} texts.`);
  }
  [...distinct.keys()].forEach((hash, i) => vectors.set(hash, embedded[i]));
}

async function writeDocument(tx, { doc, access, chunks, vectors, given }) {
  const embedded = vectors.size - given;
  const before = await findDocument(tx, doc, { lock: true });
  const documentId = await upsertDocument(tx, doc, access);
  await replaceGrants(tx, documentId, access.principals);
  if (before?.contentHash === doc.contentHash) {
    return { documentId, changed: false, embedded, kept: before.chunkCount, removed: 0 };
  }

  const plan = planChunks(await storedChunks(tx, documentId), chunks);
  if (plan.added.some((chunk) => !vectors.has(chunk.hash))) throw new DocumentChanged();
  await applyChunkPlan(tx, documentId, plan, vectors);
  return {
    documentId,
    changed: true,
    embedded,
    kept: plan.kept.length,
    removed: plan.removedIds.length,
  };
}
