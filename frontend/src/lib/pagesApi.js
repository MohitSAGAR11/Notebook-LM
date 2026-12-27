// Requests behind the Conflicts, Quality, Actions, Gaps and Sources pages.
// Shapes are described in docs/ARCHITECTURE.md, "HTTP API".
import { request } from "./http.js";

const post = (path, body, signal) => request(path, { method: "POST", body, signal });
const at = (base, id, rest = "") => `${base}/${encodeURIComponent(id)}${rest}`;

export const getConflicts = (signal) => request("/api/conflicts", { signal });
export const setConflictStatus = (id, status, signal) =>
  post(at("/api/conflicts", id, "/status"), { status }, signal);

export const getQuality = (signal) => request("/api/quality", { signal });
export const getGaps = (signal) => request("/api/gaps", { signal });

export const getActions = (signal) => request("/api/actions", { signal });
export const proposeReply = ({ sourceId, channelId, threadTs }, signal) =>
  post("/api/actions/slack-reply", { sourceId, channelId, threadTs }, signal);
export const saveDraft = (id, draft, signal) =>
  request(at("/api/actions", id), { method: "PATCH", body: { draft }, signal });
export const approveReply = (id, text, signal) => post(at("/api/actions", id, "/approve"), { text }, signal);
export const rejectReply = (id, signal) => post(at("/api/actions", id, "/reject"), {}, signal);

export const getSources = (signal) => request("/api/sources", { signal });
export const addDriveSource = (input, signal) => post("/api/sources/drive", input, signal);
export const addSlackSource = (input, signal) => post("/api/sources/slack", input, signal);
export const syncSource = (id, signal) => post(at("/api/sources", id, "/sync"), {}, signal);
export const deleteSource = (id, signal) => request(at("/api/sources", id), { method: "DELETE", signal });
