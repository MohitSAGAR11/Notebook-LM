import { EXTENSIONS } from "../ingest/extract.js";

/** Upload limits, shared by the route that enforces them and GET /api/config. */
export const UPLOAD_EXTENSIONS = EXTENSIONS;
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const UPLOADS_PER_USER = 25;
// Every passage is embedded on this server's own processor, so a 10 MB text
// file would keep it busy for many minutes. This is about 250 pages.
export const UPLOAD_MAX_CHARACTERS = 500_000;
