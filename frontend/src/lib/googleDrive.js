// Fetches one file from the visitor's own Google Drive, entirely in their
// browser: the token never reaches our server. It covers only the files they
// pick, and Google ends it within the hour.
import { formatBytes } from "./api.js";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const FILES_URL = "https://www.googleapis.com/drive/v3/files";

/** Google's own formats have no file to download, so they are exported. */
const EXPORT_AS = {
  "application/vnd.google-apps.document": "text/markdown",
  "application/vnd.google-apps.spreadsheet": "application/pdf",
  "application/vnd.google-apps.presentation": "application/pdf",
};
const ENDINGS = { "application/pdf": ".pdf", "text/markdown": ".md", "text/x-markdown": ".md", "text/plain": ".txt" };

/**
 * Ask Google for access to the files picked next.
 * @param {object} oauth2 `google.accounts.oauth2`
 * @returns {Promise<string | null>} a token, or null when the person closed the window or said no
 */
export function askForToken(oauth2, clientId) {
  return new Promise((resolve, reject) => {
    const callback = (response) => {
      if (response.error === "access_denied") return resolve(null);
      if (response.error) return reject(new Error("Google didn't give access. Try again."));
      if (!oauth2.hasGrantedAllScopes(response, DRIVE_SCOPE)) {
        return reject(new Error("Google needs your OK for this. Try again and tick the box about Google Drive files."));
      }
      resolve(response.access_token);
    };
    const onProblem = ({ type }) => {
      if (type === "popup_closed") return resolve(null);
      if (type === "popup_failed_to_open") {
        return reject(new Error("Your browser blocked Google's window. Allow pop-ups for this site, then try again."));
      }
      reject(new Error("Google's window didn't work. Try again."));
    };
    oauth2.initTokenClient({ client_id: clientId, scope: DRIVE_SCOPE, callback, error_callback: onProblem }).requestAccessToken();
  });
}

/**
 * Open Google's own window for choosing a file.
 * @param {object} picker `google.picker`
 * @param {{ token: string, apiKey: string, appId: string, origin: string, signal?: AbortSignal }} setup
 * @returns {Promise<{ id: string, name: string, mimeType: string, sizeBytes?: number } | null>} null when cancelled
 */
export function chooseFile(picker, { token, apiKey, appId, origin, signal }) {
  return new Promise((resolve, reject) => {
    let isClosed = false;
    const close = (settle, value) => {
      if (isClosed) return; // the page may be left long after a file was picked
      isClosed = true;
      dialog.setVisible(false);
      dialog.dispose();
      settle(value);
    };
    const onChange = ({ action, docs }) => {
      if (action === picker.Action.PICKED) close(resolve, docs[0]);
      if (action === picker.Action.CANCEL) close(resolve, null);
      if (action === picker.Action.ERROR) close(reject, new Error("Google's file window stopped working. Try again."));
    };
    const view = new picker.DocsView(picker.ViewId.DOCS)
      .setIncludeFolders(true)
      .setMode(picker.DocsViewMode.LIST)
      .setMimeTypes([...Object.keys(EXPORT_AS), ...Object.keys(ENDINGS)].join(","));
    const dialog = new picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(token)
      .setDeveloperKey(apiKey)
      .setAppId(appId) // without it, picking a file doesn't give access to it
      .setOrigin(origin)
      .setCallback(onChange)
      .build();
    signal?.addEventListener("abort", () => close(resolve, null), { once: true });
    dialog.setVisible(true);
  });
}

/**
 * Download what was picked, as a file the server can read.
 * @param {{ id: string, name: string, mimeType: string, sizeBytes?: number }} doc
 * @param {{ token: string, limits: { maxBytes: number, extensions: string[] }, signal?: AbortSignal, fetchImpl?: typeof fetch }} options
 * @returns {Promise<File>}
 */
export async function driveFile(doc, { token, limits, signal, fetchImpl = fetch }) {
  const exported = EXPORT_AS[doc.mimeType];
  const type = exported ?? doc.mimeType;
  const name = nameFor(doc.name, { type, isExported: Boolean(exported), extensions: limits.extensions });
  if (!name) throw new Error(`“${doc.name}” can't be read. Choose a document, a PDF or a text file.`);
  // Google gives no size for its own formats, and may give it as text.
  if (Number(doc.sizeBytes) > limits.maxBytes) {
    throw new Error(`“${doc.name}” is ${formatBytes(Number(doc.sizeBytes))}. The limit is ${formatBytes(limits.maxBytes)}.`);
  }

  const path = `${FILES_URL}/${encodeURIComponent(doc.id)}`;
  const url = exported ? `${path}/export?${new URLSearchParams({ mimeType: exported })}` : `${path}?alt=media&supportsAllDrives=true`;
  const response = await get(url, { headers: { Authorization: `Bearer ${token}` }, signal }, fetchImpl);
  if (!response.ok) throw new Error(await problemWith(doc, response));
  return new File([await response.blob()], name, { type });
}

/** The server goes by the ending of a name, so every file needs the right one. */
function nameFor(name, { type, isExported, extensions }) {
  const isUsable = extensions.some((ending) => name.toLowerCase().endsWith(ending));
  if (isUsable && !isExported) return name;
  return ENDINGS[type] ? name + ENDINGS[type] : null;
}

async function get(url, init, fetchImpl) {
  try {
    return await fetchImpl(url, init);
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error("Couldn't reach Google Drive. Check your connection and try again.", { cause: err });
  }
}

/** Google's own wording is written for developers. */
async function problemWith({ name }, response) {
  const body = await response.json().catch(() => null);
  const reason = body?.error?.errors?.[0]?.reason;
  if (reason === "exportSizeLimitExceeded") return `“${name}” is too large for Google to export.`;
  if (reason === "cannotDownloadFile") return `The owner of “${name}” doesn't allow downloads.`;
  return `Google Drive didn't hand over “${name}” (HTTP ${response.status}). Try again, or download it and upload the file.`;
}
