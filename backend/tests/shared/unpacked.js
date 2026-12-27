import { createUnpacker } from "../../src/shared/uploadFormat.js";

/**
 * All that is in the body of an upload, for tests. The site's tests use this
 * too, so it imports nothing but the format.
 * @param {Uint8Array} bytes
 * @param {number} [pieceSize] how many bytes arrive at once
 */
export function unpacked(bytes, pieceSize = Infinity) {
  const lines = [];
  const unpacker = createUnpacker((line) => lines.push(line));
  for (let start = 0; start < bytes.length; start += pieceSize) unpacker.add(bytes.subarray(start, start + pieceSize));
  return { lines, vectors: unpacker.end() };
}
