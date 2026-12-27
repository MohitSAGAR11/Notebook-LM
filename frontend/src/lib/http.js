// One place that talks to the API: base URL, token, and readable errors.

const API = (import.meta.env?.VITE_API_URL || "").replace(/\/+$/, "");
const TOKEN_KEY = "brain.token";

export const SESSION_EXPIRED = "brain:session-expired";

// sessionStorage: the token goes away with the tab. Storage can be blocked, so
// a copy in memory keeps the page working without it.
let memoryToken = null;

export function getToken() {
  if (memoryToken) return memoryToken;
  try {
    memoryToken = sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null; // storage blocked: memory only
  }
  return memoryToken;
}

export function setToken(token) {
  memoryToken = token;
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage blocked: memory only
  }
}

export class ApiError extends Error {
  constructor(message, { status, code, cause } = {}) {
    super(message, { cause });
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function readError(status, body) {
  if (body && typeof body.error === "string") return body.error;
  if (status === 0) return "Couldn't reach the server. Check your connection and try again.";
  if (status === 429) return "That's a lot of requests. Wait a minute and try again.";
  if (status >= 500) return "The server hit an error while working on this. Try again in a moment.";
  return `The request failed (HTTP ${status}).`;
}

export const apiUrl = (path) => `${API}${path}`;

/**
 * @param {string} path e.g. "/api/documents"
 * @param {{ method?: string, body?: unknown, signal?: AbortSignal }} [options]
 * @returns {Promise<any>} parsed JSON, or null for 204
 */
export async function request(path, { method = "GET", body, signal } = {}) {
  const token = getToken();
  let res;
  try {
    res = await fetch(apiUrl(path), {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError(readError(0), { status: 0, cause: err });
  }
  if (res.status === 204) return null;
  const data = await res.json().catch((err) => {
    if (err.name === "AbortError") throw err; // stopped mid-download
    return null;
  });
  if (res.ok && data) return data;
  // A late 401 for an earlier token must not end the session that replaced it.
  if (res.status === 401 && token && token === getToken()) window.dispatchEvent(new Event(SESSION_EXPIRED));
  throw new ApiError(readError(res.status, data), { status: res.status, code: data?.code });
}
