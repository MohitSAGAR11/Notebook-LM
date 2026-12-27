import { setImmediate as letOthersIn } from "node:timers/promises";
import { z } from "zod";
import { toChunk } from "../ingest/chunker.js";
import { badRequest, parseInput } from "../lib/errors.js";
import { PASSAGE_LIMITS } from "../shared/passages.js";
import { VECTOR_LENGTH } from "../shared/searchModel.js";
import { createUnpacker, UploadFormatError } from "../shared/uploadFormat.js";
import { cleanFileName, extensionOf } from "./fileName.js";
import { UPLOAD_EXTENSIONS, UPLOAD_MAX_BYTES, UPLOAD_MAX_PASSAGES } from "./limits.js";

const MAX_NAME = 1_000; // cleaned and shortened below
const MAX_HEADING = 1_300; // six levels of 200 characters and what joins them
const MAX_PAGE = 1_000_000;
const LENGTH_TOLERANCE = 0.01;
const CHECKED_AT_ONCE = 500; // vectors, before other people's requests get a turn

const storable = z.string().refine((text) => !text.includes("\u0000"), "can't contain a NUL character");
const FileSchema = z.strictObject({
  name: z.string().min(1).max(MAX_NAME),
  bytes: z.number().int().min(0).max(UPLOAD_MAX_BYTES),
});
const PassageSchema = z.tuple([
  storable.max(MAX_HEADING).nullable(),
  z.number().int().min(1).max(MAX_PAGE).nullable(),
  storable.max(PASSAGE_LIMITS.max).regex(/\S/, "is empty"),
]);

const invalid = (message, options) => badRequest(message, { code: "invalid_input", ...options });

/** @param {string} raw @returns {string} a name that is safe to show, of a type people can upload */
export function parseFileName(raw) {
  const name = cleanFileName(raw);
  if (UPLOAD_EXTENSIONS.includes(extensionOf(name))) return name;
  throw badRequest(`That file type isn't supported. Use ${UPLOAD_EXTENSIONS.join(", ")}.`, { code: "unsupported_type" });
}

/** @typedef {{ name: string, bytes: number, chunks: ReturnType<typeof toChunk>[], vectors: Map<string, Float32Array> | null }} UploadedFile */

/**
 * Checks what a browser made of a file, while it arrives. Anyone can write these
 * bytes by hand, so nothing in them is trusted, only its effect is bounded:
 * whatever they say is stored for the sender alone.
 * @returns {{ add(piece: Uint8Array): void, end(): Promise<UploadedFile> }} `add` throws at the first line that is wrong
 */
export function createUploadParser() {
  const chunks = [];
  let file = null;
  const unpacker = createUnpacker((line) => {
    if (file) chunks.push(parsePassage(line, chunks.length));
    else file = parseFile(line);
  });
  return {
    add: (piece) => refusing(() => unpacker.add(piece)),
    async end() {
      const vectors = refusing(() => unpacker.end());
      if (chunks.length === 0) throw invalid("There is no text in the upload.");
      return { ...file, chunks, vectors: vectors && (await vectorsByHash(chunks, vectors)) };
    },
  };
}

function refusing(work) {
  try {
    return work();
  } catch (err) {
    if (!(err instanceof UploadFormatError)) throw err;
    throw invalid("The upload couldn't be read. Try again.", { cause: err });
  }
}

function parseFile(line) {
  const { name, bytes } = parseInput(FileSchema, line);
  return { name: parseFileName(name), bytes };
}

function parsePassage(line, countSoFar) {
  if (countSoFar === UPLOAD_MAX_PASSAGES) throw invalid("There is too much text in the upload.");
  const [heading, page, text] = parseInput(PassageSchema, line);
  return toChunk({ heading, page, text });
}

async function vectorsByHash(chunks, vectors) {
  const byHash = new Map();
  for (const [i, { hash }] of chunks.entries()) {
    const vector = vectors.subarray(i * VECTOR_LENGTH, (i + 1) * VECTOR_LENGTH);
    if (!hasLengthOne(vector)) throw invalid(`The vector of passage ${i + 1} isn't usable.`);
    byHash.set(hash, vector);
    if ((i + 1) % CHECKED_AT_ONCE === 0) await letOthersIn();
  }
  return byHash;
}

/** Any other vector, or one with something that isn't a number, would spoil every search. */
function hasLengthOne(vector) {
  const length = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return Math.abs(length - 1) <= LENGTH_TOLERANCE; // false for NaN too
}
