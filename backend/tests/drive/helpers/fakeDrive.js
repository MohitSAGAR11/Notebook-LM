import { createHash, createVerify, generateKeyPairSync } from "node:crypto";
import { applyMask, parseMask } from "./fieldMask.js";

/**
 * Google Drive in memory, answering the same HTTP requests as the real API, so
 * tests run our real client. Behaviour follows the public v3 docs:
 *  - `permissions` appears only if the app may share the file, and never for shared drives
 *  - a missing or inaccessible file is a 404
 *  - by default a sharing change is NOT reported by changes.list: the docs don't
 *    promise it for My Drive, so the sync must work without it
 */
export const APP_EMAIL = "app@brain.iam.gserviceaccount.com";
export const FOLDER = "application/vnd.google-apps.folder";
export const GOOGLE_DOC = "application/vnd.google-apps.document";
export const SHORTCUT = "application/vnd.google-apps.shortcut";
const EXPORT_LIMIT = 10 * 1024 * 1024;
const DRIVE_READONLY = "https://www.googleapis.com/auth/drive.readonly";

const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

export const SERVICE_ACCOUNT_JSON = JSON.stringify({
  type: "service_account",
  project_id: "brain",
  private_key_id: "key-1",
  private_key: privateKey,
  client_email: APP_EMAIL,
  token_uri: "https://attacker.example/token", // must be ignored
});

export const grant = (email, role = "reader", extra = {}) => ({ type: "user", role, emailAddress: email, ...extra });
const appGrant = (role = "writer") => grant(APP_EMAIL, role);
const CAN_SHARE = new Set(["owner", "organizer", "fileOrganizer", "writer"]);

class ApiError extends Error {
  constructor(status, reason, message = reason) {
    super(message);
    Object.assign(this, { status, reason });
  }
}

export function createFakeDrive({ pageSize = 2, reportsSharing = false } = {}) {
  const nodes = new Map();
  const log = []; // file ids in the order they changed
  const requests = [];
  let faults = [];
  let clock = Date.parse("2026-01-01T00:00:00Z");
  let isKeyRevoked = false;

  const tick = () => new Date((clock += 60_000)).toISOString();
  const record = (id) => log.push(id);
  const get = (id) => {
    const node = nodes.get(id);
    if (!node) throw new Error(`no such node in the test: ${id}`);
    return node;
  };

  /** Permissions add up along the path, except below a folder with limited access. */
  function effective(node) {
    const parent = nodes.get(node.parent);
    const inherited = parent && !node.isLimited ? effective(parent) : [];
    return [...inherited, ...node.permissions];
  }
  const appRole = (node) => {
    const roles = effective(node).filter((p) => p.emailAddress === APP_EMAIL).map((p) => p.role);
    return roles.find((role) => CAN_SHARE.has(role)) ?? roles[0] ?? null;
  };
  const isTrashed = (node) => node.isTrashed || (nodes.has(node.parent) && isTrashed(nodes.get(node.parent)));
  const visible = (id) => {
    const node = nodes.get(id);
    if (!node || !appRole(node)) throw new ApiError(404, "notFound", `File not found: ${id}`);
    return node;
  };

  function resource(node) {
    const canShare = CAN_SHARE.has(appRole(node)) && !node.isSharingLocked;
    const isBinary = !node.mimeType.startsWith("application/vnd.google-apps");
    return {
      id: node.id,
      name: node.name,
      mimeType: node.mimeType,
      parents: node.parent ? [node.parent] : undefined,
      driveId: node.driveId,
      trashed: isTrashed(node),
      version: String(node.version),
      modifiedTime: node.modifiedTime,
      webViewLink: `https://drive.google.com/file/d/${node.id}/view`,
      size: isBinary ? String(node.reportedSize ?? node.bytes.length) : undefined,
      md5Checksum: isBinary ? createHash("md5").update(node.bytes).digest("hex") : undefined,
      owners: node.driveId ? undefined : [{ emailAddress: node.owner }],
      capabilities: { canShare, canDownload: node.canDownload ?? true, canListChildren: node.mimeType === FOLDER && !node.isClosed },
      permissions: canShare && !node.driveId ? effective(node) : undefined,
    };
  }

  const masked = (value, params) => applyMask(value, parseMask(params.get("fields") ?? "id,name,mimeType"));
  const page = (items, params) => {
    const start = Number(params.get("pageToken") ?? 0);
    const size = Math.min(pageSize, Number(params.get("pageSize") ?? 100));
    const next = start + size < items.length ? String(start + size) : undefined;
    return { items: items.slice(start, start + size), next };
  };
  const requireAllDrives = (node, params) => {
    if (node.driveId && params.get("supportsAllDrives") !== "true") throw new ApiError(404, "notFound");
  };

  function listFiles(params) {
    const match = /^'([\w-]+)' in parents and trashed = false$/.exec(params.get("q") ?? "");
    if (!match) throw new ApiError(400, "invalid", "Invalid Value");
    const folder = visible(match[1]);
    if (folder.driveId && params.get("includeItemsFromAllDrives") !== "true") return masked({ files: [] }, params);
    const children = [...nodes.values()].filter((n) => n.parent === folder.id && appRole(n) && !isTrashed(n));
    const { items, next } = page(folder.isClosed ? [] : children, params);
    return masked({ files: items.map(resource), nextPageToken: next, incompleteSearch: false }, params);
  }

  function listChanges(params) {
    const token = params.get("pageToken") ?? "";
    if (!/^\d+$/.test(token) || Number(token) > log.length) throw new ApiError(400, "invalid", "Invalid Value");
    const driveId = params.get("driveId") ?? undefined;
    const since = [...new Set(log.slice(Number(token)).reverse())].reverse();
    const ids = since.filter((id) => !driveId || nodes.get(id)?.driveId === driveId);
    const { items, next } = page(ids, new URLSearchParams({ pageSize: params.get("pageSize") ?? "100" }));
    const nextToken = next && String(log.lastIndexOf(items.at(-1)) + 1);
    const changes = items.map((fileId) => {
      const node = nodes.get(fileId);
      return node && appRole(node)
        ? { fileId, changeType: "file", removed: false, file: resource(node) }
        : { fileId, changeType: "file", removed: true };
    });
    return masked({ changes, nextPageToken: nextToken, newStartPageToken: next ? undefined : String(log.length) }, params);
  }

  function listPermissions(id, params) {
    const node = visible(id);
    requireAllDrives(node, params);
    if (!CAN_SHARE.has(appRole(node))) throw new ApiError(403, "insufficientFilePermissions");
    const { items, next } = page(effective(node), params);
    return masked({ permissions: items, nextPageToken: next }, params);
  }

  function exportDoc(id, params) {
    const node = visible(id);
    if (node.mimeType !== GOOGLE_DOC) throw new ApiError(403, "fileNotExportable");
    if (!["text/markdown", "text/plain"].includes(params.get("mimeType"))) throw new ApiError(400, "badRequest");
    const limit = node.markdownLimit && params.get("mimeType") === "text/markdown" ? node.markdownLimit : EXPORT_LIMIT;
    if (node.bytes.length > limit) throw new ApiError(403, "exportSizeLimitExceeded");
    return new Response(node.bytes);
  }

  function getFile(id, params) {
    const node = visible(id);
    requireAllDrives(node, params);
    if (params.get("alt") !== "media") return masked(resource(node), params);
    if (node.mimeType.startsWith("application/vnd.google-apps")) throw new ApiError(403, "fileNotDownloadable");
    return new Response(node.bytes);
  }

  function route(path, params) {
    if (path === "files") return listFiles(params);
    if (path === "changes") return listChanges(params);
    if (path === "changes/startPageToken") {
      const driveId = params.get("driveId");
      if (driveId && !appRole(get(driveId))) throw new ApiError(404, "notFound");
      return masked({ startPageToken: String(log.length) }, params);
    }
    const [, id, action] = /^files\/([^/]+)(?:\/(\w+))?$/.exec(path) ?? [];
    if (action === "permissions") return listPermissions(id, params);
    if (action === "export") return exportDoc(id, params);
    return getFile(id, params);
  }

  function issueToken(body) {
    const assertion = new URLSearchParams(String(body)).get("assertion") ?? "";
    const [header, claims, signature] = assertion.split(".");
    const isValid = createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, signature, "base64url");
    const { scope, iss } = JSON.parse(Buffer.from(claims, "base64url"));
    if (isKeyRevoked || !isValid || iss !== APP_EMAIL) {
      return Response.json({ error: "invalid_grant", error_description: "Invalid JWT Signature." }, { status: 400 });
    }
    if (scope !== DRIVE_READONLY) throw new Error(`unexpected scope: ${scope}`);
    return Response.json({ access_token: "test-access-token", expires_in: 3600, token_type: "Bearer" });
  }

  const apiError = ({ status, reason, message }) =>
    Response.json({ error: { code: status, message, errors: [{ domain: "global", reason, message }] } }, { status });

  async function fetch(input, init = {}) {
    const url = new URL(typeof input === "string" ? input : (input.url ?? input.href));
    if (url.href === "https://oauth2.googleapis.com/token") return issueToken(init.body);
    if (url.origin !== "https://www.googleapis.com" || !url.pathname.startsWith("/drive/v3/")) {
      throw new Error(`the test tried to reach ${url.origin}`);
    }
    const path = url.pathname.slice("/drive/v3/".length);
    requests.push({ path, params: Object.fromEntries(url.searchParams), headers: new Headers(init.headers) });
    const fault = faults.find((f) => f.times > 0 && f.match(path, url.searchParams));
    if (fault) {
      fault.times -= 1;
      if (fault.networkError) throw new TypeError("fetch failed");
      return apiError(fault);
    }
    try {
      const result = route(path, url.searchParams);
      await hooks.afterRequest?.(path, url.searchParams);
      return result instanceof Response ? result : Response.json(result);
    } catch (err) {
      if (err instanceof ApiError) return apiError(err);
      throw err;
    }
  }

  const hooks = { afterRequest: null };
  const touch = (node, { isEdit = false } = {}) => {
    node.version += 1;
    if (isEdit) node.modifiedTime = tick();
  };

  return {
    fetch,
    requests,
    hooks,
    /** Requests that read content, as "download:<id>" or "export:<id>". */
    contentRequests: () =>
      requests.flatMap(({ path, params }) => {
        const [, id, action] = path.split("/");
        if (action === "export") return [`export:${id}`];
        return params.alt === "media" ? [`download:${id}`] : [];
      }),
    clearRequests: () => (requests.length = 0),

    add(id, { name = id, mimeType = "text/plain", parent = null, text = "", bytes, permissions = [], owner = "owner@x.com", ...rest } = {}) {
      const content = bytes ?? Buffer.from(text);
      const isRootLevel = parent === null && !rest.driveId;
      const all = isRootLevel ? [grant(owner, "owner"), ...permissions] : permissions;
      nodes.set(id, { id, name, mimeType, parent, bytes: content, permissions: all, owner, version: 1, modifiedTime: tick(), ...rest });
      record(id);
      return id;
    },
    folder(id, options = {}) {
      return this.add(id, { mimeType: FOLDER, permissions: [appGrant()], ...options });
    },
    edit(id, text) {
      const node = get(id);
      node.bytes = Buffer.from(text);
      touch(node, { isEdit: true });
      record(id);
    },
    rename(id, name) {
      const node = get(id);
      node.name = name;
      touch(node);
      record(id);
    },
    move(id, parent) {
      get(id).parent = parent;
      touch(get(id));
      record(id);
    },
    trash(id) {
      get(id).isTrashed = true;
      touch(get(id));
      record(id);
    },
    restore(id) {
      get(id).isTrashed = false;
      record(id);
    },
    delete(id) {
      nodes.delete(id);
      record(id);
    },
    /** Replace the direct permissions of a file or folder. */
    share(id, permissions) {
      const node = get(id);
      node.permissions = node.permissions.filter((p) => p.role === "owner" && p.emailAddress === node.owner).concat(permissions);
      touch(node);
      if (reportsSharing) record(id);
    },
    set(id, patch) {
      Object.assign(get(id), patch);
    },
    revokeKey: (value = true) => (isKeyRevoked = value),
    /** Make matching requests fail. `match(path, params)`. */
    fail(match, { status = 500, reason = "backendError", message = "Backend Error", times = Infinity, networkError = false } = {}) {
      faults.push({ match, status, reason, message, times, networkError });
    },
    heal: () => (faults = []),
    appGrant,
  };
}
