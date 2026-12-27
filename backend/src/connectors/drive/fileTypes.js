const GOOGLE_APPS = "application/vnd.google-apps";
export const FOLDER = `${GOOGLE_APPS}.folder`;
export const GOOGLE_DOC = `${GOOGLE_APPS}.document`;

/** Leaves room for the text and its embeddings on a 512 MB server. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

const READABLE_TYPES = new Set(["application/pdf", "text/plain", "text/markdown", "text/x-markdown"]);
const READABLE_NAME = /\.(pdf|txt|md|markdown)$/i; // Drive often calls a .md file "application/octet-stream"
const FOLDER_ID = /^[\w-]{10,}$/;
const FOLDER_PATH = /\/folders\/([\w-]{10,})/;

// Raise this when text extraction improves, so files are read again.
const READER_VERSION = 1;

/** Google Docs, PDF, Markdown and plain text. Shortcuts are left out, so nothing outside the folder is followed. */
export function isReadable({ mimeType, name, size }) {
  if (mimeType === GOOGLE_DOC) return true;
  if (mimeType.startsWith(GOOGLE_APPS)) return false;
  return (READABLE_TYPES.has(mimeType) || READABLE_NAME.test(name)) && Number(size ?? 0) <= MAX_FILE_BYTES;
}

/**
 * Changes whenever the content might have. Google Docs have no checksum, so
 * their version is used: it can also move without an edit, and then the hash
 * of the exported text shows that nothing changed.
 */
export const revisionOf = ({ md5Checksum, version }) =>
  `${READER_VERSION}:${md5Checksum ? `md5:${md5Checksum}` : `version:${version}`}`;

/** @param {string} input a folder id or a link copied from Google Drive @returns {string | null} */
export function folderIdFrom(input) {
  const value = input.trim();
  if (FOLDER_ID.test(value)) return value;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url?.hostname !== "drive.google.com") return null;
  const id = FOLDER_PATH.exec(url.pathname)?.[1] ?? url.searchParams.get("id") ?? "";
  return FOLDER_ID.test(id) ? id : null;
}
