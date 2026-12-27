import { EXTENSIONS } from "../ingest/extract.js";
import { PASSAGE_LIMITS } from "../shared/passages.js";
import { VECTOR_LENGTH } from "../shared/searchModel.js";

const MEGABYTE = 1024 * 1024;
const MINUTE_MS = 60 * 1000;
// Three bytes for each of 1,000 characters, as Hindi and Chinese take, and the vector.
const MAX_PASSAGE_BYTES = 3 * 1024 + VECTOR_LENGTH * Float32Array.BYTES_PER_ELEMENT;

/** Upload limits. GET /api/config tells the site the ones it needs. */
export const UPLOAD_EXTENSIONS = EXTENSIONS;

// The visitor's own browser reads the file and sends only its text, so the size
// costs this server nothing. It is as much as browsers can take: a PDF needs one
// piece of memory for all of it, and Chrome gives out about 2 GB at most.
export const UPLOAD_MAX_BYTES = 2000 * MEGABYTE;
export const UPLOADS_PER_USER = 25;

// Limits in passages, because each one stores a vector however short it is.
// Measured with 150,000 passages of books: 3.1 KB each, and about four a page.
// Text that takes much more than that counts for more passages (roomFor).
const PASSAGES_PER_PAGE = 4;
export const pagesFor = (passages) => Math.round(passages / PASSAGES_PER_PAGE);
export const UPLOAD_MAX_PASSAGES = 20_000;
// More than this never fits, whatever the text looks like, so the browser can stop reading.
export const UPLOAD_MAX_CHARACTERS = UPLOAD_MAX_PASSAGES * PASSAGE_LIMITS.max;
// One person's files together, so that a single account can't fill the space
// below, and because a question reads all of them: this many take it 1.2 seconds.
export const USER_MAX_PASSAGES = 40_000;
// For everyone's uploads together, about 620 MB of the free database's 1 GB.
export const ALL_UPLOADS_MAX_PASSAGES = 200_000;

// The free database is shared, and nobody knows who a guest is: they get less
// room each, and together too little to crowd out people with an account.
// Per address and day, because starting another visit is free.
export const GUEST_LIMITS = Object.freeze({
  files: 3,
  passages: 3_000,
  sharedPassages: 60_000,
  filesPerDay: 10,
});

// Who makes the vectors. This server needs about 0.6 s for each, and a laptop a
// tenth of that, but the browser has to download 20 MB first. So a short file is
// done here, a longer one in the browser, and here only if the browser can't.
export const EASY_PASSAGES = 24;
export const EMBED_HERE_MAX = 800;
export const GUEST_EMBED_HERE_MAX = 200;

// The memory one upload may take. No file within the limits above needs more.
export const UPLOAD_MAX_BODY_BYTES = UPLOAD_MAX_PASSAGES * MAX_PASSAGE_BYTES;
export const GUEST_MAX_BODY_BYTES = GUEST_LIMITS.passages * MAX_PASSAGE_BYTES;

// One upload is handled at a time, and these are the others.
export const UPLOADS_WAITING = 5;
export const UPLOAD_MAX_WAIT_MS = 5 * MINUTE_MS;
// A slow sender keeps everyone else waiting. A book of 300 pages is about 3 MB.
export const UPLOAD_RECEIVE_TIMEOUT_MS = 5 * MINUTE_MS;
// Guests have a line of their own, and only its first one stands in the line
// above. So they hold up people with an account by one file at most, and briefly.
export const GUEST_UPLOADS_WAITING = 3;
export const GUEST_RECEIVE_TIMEOUT_MS = 2 * MINUTE_MS;
// The longest an upload can take to arrive: both lines, then the sending. Node
// ends every request that takes longer than it was told to allow.
export const UPLOAD_LONGEST_MS = 2 * UPLOAD_MAX_WAIT_MS + UPLOAD_RECEIVE_TIMEOUT_MS;
