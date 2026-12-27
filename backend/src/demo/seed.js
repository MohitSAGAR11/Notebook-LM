import { createHash } from "node:crypto";
import { loadCorpus, loadQuestions } from "../../eval/loadCorpus.js";
import { ingestDocument, removeDocument } from "../ingest/ingestDocument.js";
import { savePeople } from "./people.js";
import { readFoundConflicts, saveSampleConflicts } from "./sampleConflicts.js";
import { saveSampleGaps } from "./sampleGaps.js";

const SETUP_LOCK = 728_118; // arbitrary, shared by every instance of this app

/**
 * Make the database match the invented demo company in backend/eval/corpus/.
 * Runs at every start, so it writes only what changed, and it only ever touches
 * the demo source, the reserved company domain and rows marked as samples.
 * @param {object} ctx see docs/ARCHITECTURE.md
 * @param {{ ingest?: typeof ingestDocument, remove?: typeof removeDocument, corpus?: ReturnType<typeof loadCorpus>,
 *           questions?: ReturnType<typeof loadQuestions>, foundConflicts?: string[] }} [options] replaced in tests and evaluations
 * @returns {Promise<{ sourceId: string, stats: { added: number, updated: number, removed: number, unchanged: number, embedded: number, restricted: number } }>}
 */
export async function seedDemo(
  ctx,
  {
    ingest = ingestDocument,
    remove = removeDocument,
    corpus = loadCorpus(),
    questions = loadQuestions(),
    foundConflicts = readFoundConflicts(),
  } = {},
) {
  // Two instances starting together must not both create the source.
  const sourceId = await ctx.db.tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock($1)", [SETUP_LOCK]);
    const id = await saveSource(tx, corpus);
    await savePeople(tx, { sourceId: id, corpus });
    await saveSampleGaps(tx, { questions, now: ctx.now() });
    return id;
  });
  const stats = await saveDocuments(ctx, { sourceId, documents: corpus.documents, ingest, remove });
  await saveSampleConflicts(ctx.db, { sourceId, conflicts: corpus.conflicts.filter(({ id }) => foundConflicts.includes(id)) });
  await markSynced(ctx, sourceId, stats);
  return { sourceId, stats };
}

async function saveSource(tx, { company, channels }) {
  const config = JSON.stringify({ teamId: company.slackTeam, channels: channels.map(({ id, name }) => ({ id, name })) });
  const { rows } = await tx.query("select id from sources where connector = 'demo' order by created_at, id limit 1");
  if (rows.length === 0) {
    const { rows: created } = await tx.query(
      "insert into sources (connector, name, config) values ('demo', $1, $2::jsonb) returning id",
      [company.name, config],
    );
    return created[0].id;
  }
  await tx.query("update sources set name = $2, config = $3::jsonb where id = $1", [rows[0].id, company.name, config]);
  return rows[0].id;
}

/**
 * This runs at every start and the database can be far away, so documents that
 * are already right are found with one query instead of being saved again.
 */
async function saveDocuments(ctx, { sourceId, documents, ingest, remove }) {
  const stored = await storedDocuments(ctx.db, sourceId);
  const inputs = documents.map((doc) => toInput(sourceId, doc));
  const outdated = inputs.filter((input) => !isCurrent(stored.get(input.externalId), input));

  let embedded = 0;
  for (const input of outdated) embedded += (await ingest(ctx, input)).embedded; // one at a time keeps memory flat
  const wanted = new Set(documents.map((doc) => doc.id));
  const stale = [...stored.keys()].filter((id) => !wanted.has(id));
  for (const externalId of stale) await remove(ctx, { sourceId, externalId });

  const updated = outdated.filter((input) => stored.has(input.externalId)).length;
  return {
    added: outdated.length - updated,
    updated,
    removed: stale.length,
    unchanged: inputs.length - outdated.length,
    embedded,
    restricted: 0, // files whose permissions couldn't be read; the manifest always can be
  };
}

/** @returns {Promise<Map<string, { fingerprint: string | null, aclStatus: string, grants: string[] }>>} */
async function storedDocuments(db, sourceId) {
  const { rows } = await db.query(
    `select d.external_id as id, d.metadata->>'fingerprint' as fingerprint, d.acl_status as "aclStatus",
            array(select a.principal from document_acl a where a.document_id = d.id) as grants
     from documents d where d.source_id = $1`,
    [sourceId],
  );
  return new Map(rows.map(({ id, ...row }) => [id, row]));
}

/** Grants are compared with what is really stored, so a grant changed by hand is put right. */
function isCurrent(stored, { metadata, access }) {
  if (!stored || stored.aclStatus !== access.status || stored.fingerprint !== metadata.fingerprint) return false;
  return JSON.stringify([...stored.grants].sort()) === JSON.stringify([...access.principals].sort());
}

function toInput(sourceId, doc) {
  const input = {
    externalId: doc.id,
    kind: doc.kind,
    title: doc.title,
    url: null,
    mimeType: doc.kind === "file" ? "text/markdown" : null,
    ownerEmail: doc.ownerEmail,
    sections: doc.sections,
    contentHash: sha256([doc.title, doc.sections]),
    sourceUpdatedAt: doc.updatedAt,
    metadata: { tags: doc.tags, ...threadMetadata(doc) },
    access: { principals: doc.access, status: "ok", note: null },
  };
  return { ...input, sourceId, metadata: { ...input.metadata, fingerprint: sha256(input) } };
}

const sha256 = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** The same fields the Slack connector stores, so demo threads can be replied to like real ones. */
function threadMetadata({ thread }) {
  if (!thread) return {};
  const { teamId, channelId, channelName, threadTs, author, excerpt, messageTs } = thread;
  return { teamId, channelId, channelName, threadTs, author, excerpt, messageTs };
}

/** Only a run that changed something counts, so a restart leaves the last useful numbers in place. */
async function markSynced({ db, now }, sourceId, stats) {
  const hasChanged = stats.added + stats.updated + stats.removed > 0;
  await db.query(
    `update sources set last_synced_at = $2, last_sync_stats = $3::jsonb, status = 'idle', last_error = null
     where id = $1 and ($4 or last_synced_at is null)`,
    [sourceId, now(), JSON.stringify(stats), hasChanged],
  );
}
