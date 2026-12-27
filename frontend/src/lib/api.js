// Requests behind the app itself. The other pages have theirs in pagesApi.js.
import { ApiError, SESSION_EXPIRED, apiUrl, getToken, readError, request } from "./http.js";

const KB = 1024;
const MB = KB * KB;
const REPLY_STATUSES = new Set(["answered", "refused", "passages"]);

/** Remember a public answer for the life of the page. Never use this for anything a person sees. */
function once(load) {
  let pending = null;
  return () => {
    pending ??= load().catch((err) => {
      pending = null;
      throw err;
    });
    return pending;
  };
}

export const getConfig = once(() => request("/api/config"));
export const getPersonas = once(() => request("/api/auth/personas"));

export const getMe = () => request("/api/me");
export const signInAsPersona = (persona) => request("/api/auth/demo", { method: "POST", body: { persona } });
export const startVisit = () => request("/api/auth/guest", { method: "POST" });
/** Deletes the account or visit, with the files and questions in it. */
export const deleteMe = (signal) => request("/api/me", { method: "DELETE", signal });
export const signInWithGoogle = (credential) => request("/api/auth/google", { method: "POST", body: { credential } });

export const getSuggestions = (signal) => request("/api/suggestions", { signal });
export const getDocuments = (signal) => request("/api/documents", { signal });

const documentPath = (id) => `/api/documents/${encodeURIComponent(id)}`;
export const getDocument = (id, signal) => request(documentPath(id), { signal });
export const deleteDocument = (id, signal) => request(documentPath(id), { method: "DELETE", signal });

const listOf = (value) => (Array.isArray(value) ? value : []);

/** Check a chat reply before the page relies on it. */
export function readChatReply(data) {
  if (!REPLY_STATUSES.has(data?.status) || typeof data.answer !== "string") {
    throw new ApiError("The server sent an answer this page doesn't understand. Reload the page and try again.");
  }
  return {
    status: data.status,
    answer: data.answer,
    citations: listOf(data.citations),
    conflicts: listOf(data.conflicts),
    trace: data.trace ?? null,
  };
}

/** @param {{ question: string, history: Array<{ role: string, content: string }> }} payload */
export async function askQuestion(payload, signal) {
  return readChatReply(await request("/api/chat", { method: "POST", body: payload, signal }));
}

export function formatBytes(bytes) {
  if (bytes < KB) return `${bytes} B`;
  if (bytes < MB) return `${Math.round(bytes / KB)} KB`;
  return `${Number((bytes / MB).toFixed(1))} MB`;
}

const formatList = new Intl.ListFormat("en-GB", { type: "conjunction" });
export const listExtensions = (extensions) => formatList.format(extensions);

/**
 * Check a file before sending it, so an obvious problem never costs a trip.
 * @param {{ name: string, size: number }} file
 * @param {{ maxBytes: number, extensions: string[] }} limits from /api/config
 * @returns {string | null} what is wrong, or null
 */
export function validateFile(file, { maxBytes, extensions }) {
  const name = file.name.toLowerCase();
  if (!extensions.some((ext) => name.endsWith(ext))) {
    return `“${file.name}” can't be read. Choose one of these types: ${listExtensions(extensions)}.`;
  }
  if (file.size > maxBytes) {
    return `“${file.name}” is ${formatBytes(file.size)}. The limit is ${formatBytes(maxBytes)}.`;
  }
  return file.size === 0 ? `“${file.name}” is empty.` : null;
}

/** Whether sending the same file again could work: it can't when the file itself was refused. */
export const canSendAgain = ({ status, code }) => !status || status === 408 || status >= 500 || code === "upload_busy";

function readUpload(xhr, token) {
  const body = xhr.response;
  if (xhr.status >= 200 && xhr.status < 300 && body?.document) return body;
  if (xhr.status === 401 && token === getToken()) window.dispatchEvent(new Event(SESSION_EXPIRED));
  throw new ApiError(readError(xhr.status, body), { status: xhr.status, code: body?.code });
}

/**
 * XMLHttpRequest, because fetch can't report how much of a file was sent.
 * @param {File} file
 * @param {{ onProgress?: (fraction: number) => void, onSent?: () => void, signal?: AbortSignal }} [options]
 * @returns {Promise<{ document: object }>}
 */
export function uploadDocument(file, { onProgress, onSent, signal } = {}) {
  return new Promise((resolve, reject) => {
    const token = getToken();
    const xhr = new XMLHttpRequest();
    xhr.open("POST", apiUrl("/api/documents"));
    xhr.responseType = "json";
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.upload.onload = () => onSent?.();
    xhr.onload = () => {
      try {
        resolve(readUpload(xhr, token));
      } catch (err) {
        reject(err);
      }
    };
    xhr.onerror = () => reject(new ApiError(readError(0), { status: 0 }));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });

    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}
