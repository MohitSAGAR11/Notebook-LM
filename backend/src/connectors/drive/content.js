import { createHash } from "node:crypto";
import { extractSections } from "../../ingest/extract.js";
import { PDF_TOO_COSTLY } from "../../ingest/pdf.js";
import { HttpError } from "../../lib/errors.js";
import { DriveError } from "./errors.js";
import { GOOGLE_DOC, MAX_FILE_BYTES, revisionOf } from "./fileTypes.js";

const MARKDOWN = "text/markdown";
const PLAIN_TEXT = "text/plain";
const TOO_LARGE = new Set(["tooLarge", "exportSizeLimitExceeded"]);
const COSTLY_TRIES = 3;

/** How often each file, in its current version, was too slow to read. Forgotten on a restart. */
const costlyTries = new Map();

const digest = (algorithm, data) => createHash(algorithm).update(data).digest("hex");

/**
 * Read a file's text. A file that will never be readable in this version (a
 * scan, a locked PDF) comes back empty with a `problem` instead of throwing, so
 * its old text is dropped and it isn't downloaded again on every sync. A PDF
 * that was too slow gets a few syncs first, because the server may just be busy.
 * @returns {Promise<{ sections: object[], contentHash: string, problem: string | null }>}
 */
export async function readContent(client, file, { extract = extractSections } = {}) {
  const read = file.mimeType === GOOGLE_DOC ? readGoogleDoc : readBinary;
  try {
    const { sections, contentHash } = await read(client, file, extract);
    costlyTries.delete(file.id);
    return { sections, contentHash, problem: null };
  } catch (err) {
    if (!isPermanent(err) || (err.code === PDF_TOO_COSTLY && hasTriesLeft(file))) throw err;
    return { sections: [], contentHash: `unreadable:${revisionOf(file)}`, problem: err.message };
  }
}

/** Refusals from Drive can be lifted without the file changing, so apart from size they are worth retrying. */
const isPermanent = (err) => (err instanceof DriveError ? TOO_LARGE.has(err.reason) : err instanceof HttpError);

function hasTriesLeft(file) {
  const revision = revisionOf(file);
  const last = costlyTries.get(file.id);
  const count = last?.revision === revision ? last.count + 1 : 1;
  if (count < COSTLY_TRIES) costlyTries.set(file.id, { revision, count });
  else costlyTries.delete(file.id);
  return count < COSTLY_TRIES;
}

async function readGoogleDoc(client, { id }, extract) {
  const { buffer, mimeType } = await exportDoc(client, id);
  const sections = await extract({ buffer, mimeType });
  return { sections, contentHash: `sha256:${digest("sha256", JSON.stringify(sections))}` };
}

/** Markdown keeps the headings. Images make it bigger, so past Google's 10 MB limit plain text may still fit. */
async function exportDoc(client, id) {
  try {
    return { buffer: await client.exportFile(id, MARKDOWN, MAX_FILE_BYTES), mimeType: MARKDOWN };
  } catch (err) {
    if (!TOO_LARGE.has(err.reason)) throw err;
    return { buffer: await client.exportFile(id, PLAIN_TEXT, MAX_FILE_BYTES), mimeType: PLAIN_TEXT };
  }
}

async function readBinary(client, { id, name, mimeType, md5Checksum }, extract) {
  const buffer = await client.downloadFile(id, MAX_FILE_BYTES);
  const md5 = digest("md5", buffer);
  if (md5Checksum && md5 !== md5Checksum) {
    throw new DriveError("This file changed while it was being read.", { reason: "changedWhileReading", isTransient: true });
  }
  return { sections: await extract({ buffer, mimeType, fileName: name }), contentHash: `md5:${md5}` };
}
