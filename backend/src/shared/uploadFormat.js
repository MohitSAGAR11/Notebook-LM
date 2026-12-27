import { VECTOR_LENGTH } from "./searchModel.js";

/**
 * How a file that the visitor's browser has read travels to the server: four
 * bytes with the length of the text, the text, and then the vectors as they are
 * in memory. Written as text, the vectors alone would be three times as large.
 *
 * The text is one line of JSON about the file and one for each passage, so the
 * server can check each line before it unpacks the next. As a single JSON,
 * 16 MB of "[],[],[]" would unpack to 300 MB before anything could be checked.
 */

const HEAD_BYTES = 4;
const VECTOR_BYTES = VECTOR_LENGTH * Float32Array.BYTES_PER_ELEMENT;
const NEWLINE = 10; // never inside a line: JSON writes it as \n
const MAX_LINE_BYTES = 16 * 1024; // the longest passage and heading, if every character took six bytes
const NOTHING = new Uint8Array(0);

/** @typedef {[heading: string | null, page: number | null, text: string]} PackedPassage */

export class UploadFormatError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "UploadFormatError";
  }
}
const cutOff = () => new UploadFormatError("The upload was cut off.");

/**
 * @param {{ name: string, bytes: number, passages: PackedPassage[] }} upload `bytes` is the size of the file itself
 * @param {Float32Array | null} [vectors] one after the other, in the order of the passages; without them the server makes them
 * @returns {(Uint8Array | Float32Array)[]} parts for a Blob
 */
export function packUpload({ passages, ...file }, vectors = null) {
  const lines = [file, ...passages].map((line) => JSON.stringify(line)).join("\n");
  const text = new TextEncoder().encode(lines);
  const head = new Uint8Array(HEAD_BYTES);
  new DataView(head.buffer).setUint32(0, text.length, true);
  return vectors ? [head, text, vectors] : [head, text];
}

/**
 * Takes an upload apart while it arrives, so nothing of it is in memory twice:
 * a book fills a good part of what a small server has. Only the layout is
 * checked here, not what the lines say.
 * @param {(line: unknown) => void} onLine gets each line once it is complete, first the one about the file
 * @returns {{ add(piece: Uint8Array): void, end(): Float32Array | null }} `end` checks that nothing is missing, and returns the vectors
 */
export function createUnpacker(onLine) {
  const kept = new Uint8Array(MAX_LINE_BYTES); // the head or a line, until all of it is here
  let keptBytes = 0;
  let textLeft = null; // bytes, known once the head is here
  let lineCount = 0;
  let vectors = null;
  let vectorBytes = 0;

  /** Copies, because a piece is only lent to us until the next one arrives. */
  const keep = (part) => {
    if (keptBytes + part.length > kept.length) throw new UploadFormatError("A line in the upload is too long.");
    kept.set(part, keptBytes);
    keptBytes += part.length;
  };
  const finishLine = () => {
    onLine(parseLine(kept.subarray(0, keptBytes)));
    keptBytes = 0;
    lineCount += 1;
  };

  /** Each of these uses the start of a piece, and returns the rest of it. */
  const takeHead = (piece) => {
    const missing = HEAD_BYTES - keptBytes;
    keep(piece.subarray(0, missing));
    if (keptBytes === HEAD_BYTES) {
      textLeft = new DataView(kept.buffer).getUint32(0, true);
      keptBytes = 0;
    }
    return piece.subarray(missing);
  };
  const takeText = (piece) => {
    const text = piece.subarray(0, textLeft);
    textLeft -= text.length;
    let start = 0;
    for (let end = text.indexOf(NEWLINE); end !== -1; end = text.indexOf(NEWLINE, start)) {
      keep(text.subarray(start, end));
      finishLine();
      start = end + 1;
    }
    keep(text.subarray(start));
    if (textLeft === 0) finishLine();
    return piece.subarray(text.length);
  };
  const takeVectors = (piece) => {
    if (lineCount === 0) throw cutOff();
    vectors ??= new Uint8Array((lineCount - 1) * VECTOR_BYTES); // one for each passage
    if (vectorBytes + piece.length > vectors.length) throw new UploadFormatError("There are too many vectors.");
    vectors.set(piece, vectorBytes);
    vectorBytes += piece.length;
    return NOTHING;
  };
  const take = (piece) => {
    if (textLeft === null) return takeHead(piece);
    return textLeft > 0 ? takeText(piece) : takeVectors(piece);
  };

  return {
    add(piece) {
      for (let rest = piece; rest.length > 0; ) rest = take(rest);
    },
    end() {
      if (textLeft !== 0 || lineCount === 0) throw cutOff();
      if (!vectors) return null;
      if (vectorBytes !== vectors.length) throw cutOff();
      return new Float32Array(vectors.buffer);
    },
  };
}

function parseLine(bytes) {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (cause) {
    throw new UploadFormatError("The upload isn't readable.", { cause });
  }
}
