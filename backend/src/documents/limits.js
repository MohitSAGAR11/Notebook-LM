import { EXTENSIONS } from "../ingest/extract.js";

/** Upload limits, shared by the route that enforces them and GET /api/config. */
export const UPLOAD_EXTENSIONS = EXTENSIONS;
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const UPLOADS_PER_USER = 25;
// Every passage is embedded on this server's own processor, so a 10 MB text
// file would keep it busy for many minutes. This is about 250 pages.
export const UPLOAD_MAX_CHARACTERS = 500_000;

// Limits in passages, because each one stores a vector however short it is:
// 19 KB of tiny sections took 11 MB. A stored passage is 2 to 13 KB, usually 6.
export const UPLOAD_MAX_PASSAGES = 2_000;
// One person's files together, so that a single account can't fill the space below.
export const USER_MAX_PASSAGES = 4_000;
// For everyone's uploads together, about 115 MB of the free database's 500 MB.
export const ALL_UPLOADS_MAX_PASSAGES = 20_000;

// The free database is shared, and nobody knows who a guest is: they get little
// room each, and together too little to crowd out people with an account.
// Per address and day, because starting another visit is free.
export const GUEST_LIMITS = Object.freeze({
  files: 3,
  passages: 200,
  characters: 200_000,
  sharedPassages: 4_000,
  filesPerDay: 10,
});

// One upload is handled at a time, and these are the others.
export const UPLOADS_WAITING = 5;
export const UPLOAD_MAX_WAIT_MS = 2 * 60 * 1000;
// A slow sender keeps everyone else waiting. 10 MB in this time is about 0.7 Mbit/s.
export const UPLOAD_RECEIVE_TIMEOUT_MS = 2 * 60 * 1000;
// Guests have a line of their own, and only its first one stands in the line
// above. So they hold up people with an account by one file at most, and briefly.
export const GUEST_UPLOADS_WAITING = 3;
export const GUEST_RECEIVE_TIMEOUT_MS = 60 * 1000;
