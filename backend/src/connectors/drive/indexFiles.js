import { HttpError } from "../../lib/errors.js";
import { readContent } from "./content.js";
import { DriveError } from "./errors.js";
import { revisionOf } from "./fileTypes.js";
import { accessFor } from "./settleAccess.js";
import { updateDetails } from "./store.js";

/** @typedef {{ outcome: "added" | "updated" | "unchanged" | "failed", embedded: number, reason?: string }} Result */

const UNEXPECTED = "Something went wrong while reading this file. The server log has the details.";

/**
 * The second half of a sync: read new and edited files, one at a time to keep
 * memory low. A file that fails is reported and the rest go on.
 * @param {import("./settleAccess.js").Item[]} items
 * @returns {Promise<{ counts: Record<Result["outcome"], number>, embedded: number, failures: { externalId: string, reason: string }[] }>}
 */
export async function indexFiles(run, items) {
  const counts = { added: 0, updated: 0, unchanged: 0, failed: 0 };
  const failures = [];
  let embedded = 0;
  for (const item of items) {
    run.checkpoint();
    const result = await tryIndex(run, item);
    counts[result.outcome] += 1;
    embedded += result.embedded;
    if (result.outcome === "failed") failures.push({ externalId: item.file.id, reason: result.reason });
  }
  return { counts, embedded, failures };
}

/** @returns {Promise<Result>} */
async function tryIndex(run, item) {
  try {
    return item.needsContent ? await indexContent(run, item) : await refreshDetails(run, item);
  } catch (err) {
    run.checkpoint(); // stopping the whole run is not this file's failure
    // Only the id is logged: a title is content that not every operator may see.
    console.error(`[drive] file ${item.file.id} wasn't synced: ${err.message}`);
    return failed(err instanceof HttpError ? err.message : UNEXPECTED);
  }
}

const failed = (reason, embedded = 0) => ({ outcome: "failed", embedded, reason });

async function indexContent(run, { file, doc, isAccessChanged }) {
  const { client, ctx, source } = run;
  const content = await readContent(client, file);
  // Read permissions again, after the text: someone removed before the last edit must not see that edit.
  const latest = await client.getFile(file.id);
  if (latest.trashed) throw new DriveError("This file was moved to the trash during the sync.", { isTransient: true });
  const access = await accessFor(run, latest);

  run.checkpoint();
  const { changed, embedded } = await run.ingest.ingestDocument(ctx, {
    sourceId: source.id,
    externalId: file.id,
    kind: "file",
    ...detailsOf(file),
    mimeType: file.mimeType,
    ownerEmail: file.owners?.[0]?.emailAddress ?? null,
    sections: content.sections,
    contentHash: content.contentHash,
    metadata: { revision: revisionOf(file), ...(content.problem && { problem: content.problem }) },
    access,
  });
  if (content.problem) return failed(content.problem, embedded);
  if (!doc) return { outcome: "added", embedded };
  const isUpdated = changed || isAccessChanged || doc.title !== titleOf(file);
  return { outcome: isUpdated ? "updated" : "unchanged", embedded };
}

async function refreshDetails(run, { file, doc, isAccessChanged }) {
  const details = detailsOf(file);
  const isRenamed = doc.title !== details.title;
  const isSame = !isRenamed && doc.url === details.url && Number(doc.sourceUpdatedAt) === Date.parse(details.sourceUpdatedAt);
  if (!isSame) await updateDetails(run.ctx.db, doc.id, details);
  // Still the file we couldn't read last time, so keep saying so.
  if (doc.metadata.problem) return failed(doc.metadata.problem);
  return { outcome: isRenamed || isAccessChanged ? "updated" : "unchanged", embedded: 0 };
}

const titleOf = (file) => file.name.replace(/\u0000/g, "").trim() || "Untitled"; // as ingestDocument stores it

const detailsOf = (file) => ({
  title: titleOf(file),
  url: file.webViewLink ?? null,
  sourceUpdatedAt: file.modifiedTime ?? null,
});
