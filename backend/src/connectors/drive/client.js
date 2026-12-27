import { parseServiceAccount } from "./credentials.js";
import { badCredentials, DriveError, unreachable } from "./errors.js";
import { createTransport } from "./transport.js";

const SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const PAGE_SIZE = 1000;
const PERMISSIONS_PAGE_SIZE = 100; // the most Google allows
const AUTH_TIMEOUT_MS = 30_000;
const REFUSED = new Set([400, 401, 403]);

const PERMISSION_FIELDS = "type,role,emailAddress,domain,allowFileDiscovery,expirationTime,deleted,view";
export const FILE_FIELDS = [
  "id,name,mimeType,parents,driveId,trashed,size,md5Checksum,version,modifiedTime,webViewLink",
  "owners(emailAddress)",
  "capabilities(canShare,canListChildren)",
  `permissions(${PERMISSION_FIELDS})`,
].join(",");

// Without these, anything in a shared drive answers 404 or is left out.
const ONE = { supportsAllDrives: true };
const MANY = { supportsAllDrives: true, includeItemsFromAllDrives: true };

/**
 * The few read-only Drive calls we need, as plain REST.
 * @param {{ credentials: string, fetch?: typeof globalThis.fetch, sleep?: (ms: number) => Promise<void> }} options
 *   credentials: the service account key file, as JSON text
 */
export function createDriveClient({ credentials, fetch = globalThis.fetch, sleep }) {
  const account = parseServiceAccount(credentials);
  const http = createTransport({ getToken: tokenSource(account, fetch), fetch, sleep });
  const filePath = (id) => `files/${encodeURIComponent(id)}`;

  return Object.freeze({
    accountEmail: account.email,

    /** Metadata with permissions, when the app may see them. */
    getFile: (id) => http.json(filePath(id), { ...ONE, fields: FILE_FIELDS }),

    /** Everything directly inside a folder, permissions included. */
    listChildren: (folderId) =>
      readPages(
        (pageToken) =>
          http.json("files", {
            ...MANY,
            q: `'${folderId.replace(/[\\']/g, "\\$&")}' in parents and trashed = false`,
            pageSize: PAGE_SIZE,
            fields: `nextPageToken,incompleteSearch,files(${FILE_FIELDS})`,
            pageToken,
          }),
        "files",
      ),

    /** For shared drives, where `permissions` is never part of the file. */
    listPermissions: (id) =>
      readPages(
        (pageToken) =>
          http.json(`${filePath(id)}/permissions`, {
            ...ONE,
            pageSize: PERMISSIONS_PAGE_SIZE,
            fields: `nextPageToken,permissions(${PERMISSION_FIELDS})`,
            pageToken,
          }),
        "permissions",
      ),

    /** @returns {Promise<string>} a token that stands for "now" */
    async getStartPageToken({ driveId } = {}) {
      const { startPageToken } = await http.json("changes/startPageToken", { ...ONE, driveId, fields: "startPageToken" });
      return startPageToken;
    },

    /** @returns {Promise<{ changes: object[], nextToken: string }>} everything since `token` */
    async listChanges({ token, driveId }) {
      let nextToken;
      const changes = await readPages(async (pageToken = token) => {
        const page = await http.json("changes", {
          ...MANY,
          driveId,
          includeCorpusRemovals: true, // tells "moved to another drive" apart from "gone"
          pageSize: PAGE_SIZE,
          fields: `nextPageToken,newStartPageToken,changes(fileId,changeType,removed,file(${FILE_FIELDS}))`,
          pageToken,
        });
        nextToken = page.newStartPageToken ?? nextToken;
        return page;
      }, "changes");
      if (!nextToken) throw new DriveError("Google Drive returned an incomplete list of changes.", { isTransient: true });
      return { changes, nextToken };
    },

    exportFile: (id, mimeType, maxBytes) => http.bytes(`${filePath(id)}/export`, { mimeType }, maxBytes),
    downloadFile: (id, maxBytes) => http.bytes(filePath(id), { ...ONE, alt: "media" }, maxBytes),
  });
}

async function readPages(readPage, field) {
  const items = [];
  let pageToken;
  do {
    const page = await readPage(pageToken);
    // A partial list would look like deleted files, so it counts as a failure.
    if (page.incompleteSearch || (page.nextPageToken && page.nextPageToken === pageToken)) {
      throw new DriveError("Google Drive returned an incomplete list.", { isTransient: true });
    }
    items.push(...(page[field] ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return items;
}

/** The library caches the token and refreshes it before it expires. */
function tokenSource({ email, privateKey, keyId }, fetch) {
  let jwt = null;
  const connect = async () => {
    const { JWT } = await import("google-auth-library"); // on first use, to keep the server's start fast
    return new JWT({
      email,
      key: privateKey,
      keyId,
      scopes: [SCOPE],
      transporterOptions: { fetchImplementation: fetch, timeout: AUTH_TIMEOUT_MS },
    });
  };
  return async () => {
    try {
      jwt ??= await connect();
      return (await jwt.getAccessToken()).token;
    } catch (err) {
      // The library's error holds the signed request, so only its status and code go any further.
      const status = err.response?.status ?? err.status;
      console.warn(`[drive] sign-in failed: ${status ?? err.code ?? err.name}`);
      throw REFUSED.has(status) ? badCredentials() : unreachable();
    }
  };
}
