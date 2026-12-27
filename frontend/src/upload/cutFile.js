import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { FileProblem } from "../../../backend/src/shared/fileProblems.js";
import { cutSections, hashPassages, roomFor } from "../../../backend/src/shared/passages.js";
import { readTextFile } from "../../../backend/src/shared/textFile.js";

// Cutting needs thousands of hashes one after the other, and the browser's own
// function only hands each over later.
const hash = (text) => bytesToHex(sha256(utf8ToBytes(text)));

/**
 * Cut a file into passages, exactly as the server would.
 * @param {{ file?: Blob, isMarkdown?: boolean, maxCharacters?: number, sections?: import("../../../backend/src/shared/passages.js").Passage[] }} input
 *   a text file, or the pages of a PDF as `sections`
 */
export async function cutFile({ file, sections, ...options }) {
  const found = sections ?? readTextFile(await bytesOf(file), options);
  const passages = cutSections(found, hash);
  return { passages, room: roomFor(passages), contentHash: hashPassages(passages, hash) };
}

async function bytesOf(file) {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch (cause) {
    throw new FileProblem("unreadable", { cause });
  }
}
