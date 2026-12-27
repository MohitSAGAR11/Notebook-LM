import { FileProblem } from "../../../backend/src/shared/fileProblems.js";
import { loadPart, notLoaded } from "./loadPart.js";

const MAX_BYTES_PER_CHARACTER = 4;

/**
 * One task in a thread of its own, which is ended when the task is done or the
 * person cancels.
 * @param {"cut" | "embed"} task see worker.js
 * @param {object} input
 * @param {{ signal: AbortSignal, onProgress?: (progress: object) => void }} options
 */
async function inWorker(task, input, { signal, onProgress = () => {} }) {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module", name: "upload" });
  const result = new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    worker.onmessage = ({ data }) => {
      if (data.progress) onProgress(data.progress);
      else if (data.error) reject(toError(data.error));
      else resolve(data.result);
    };
    // Without a message it is the worker's own file that couldn't be fetched.
    worker.onerror = ({ message }) => reject(message ? new FileProblem("cant_prepare", { cause: message }) : notLoaded());
  });
  try {
    worker.postMessage({ task, input });
    return await result;
  } finally {
    worker.terminate();
  }
}

const toError = ({ name, code, message }) =>
  name === "FileProblem" ? new FileProblem(code) : Object.assign(new Error(message), { name });

/**
 * The passages of a file.
 * @param {File} file
 * @param {{ maxCharacters: number, signal: AbortSignal, onPage: (page: number, count: number) => void }} options
 * @returns {Promise<{ passages: import("../../../backend/src/shared/passages.js").Passage[], room: number, contentHash: string }>}
 */
export async function read(file, { maxCharacters, signal, onPage }) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) return inWorker("cut", { sections: await readPages(file, { maxCharacters, signal, onPage }) }, { signal });
  if (file.size > maxCharacters * MAX_BYTES_PER_CHARACTER) throw new FileProblem("too_much_text");
  return inWorker("cut", { file, isMarkdown: name.endsWith(".md"), maxCharacters }, { signal });
}

async function readPages(file, options) {
  const { openReader } = await loadPart(() => import("./pdfReader.js")); // only PDFs need it
  const { readWith, close } = openReader();
  try {
    return await readWith(file, options);
  } finally {
    close();
  }
}

/**
 * A vector for each passage, one after the other.
 * @param {import("../../../backend/src/shared/passages.js").Passage[]} passages
 * @param {{ signal: AbortSignal, onProgress: (progress: { step: "model" | "passages", fraction: number }) => void }} options
 * @returns {Promise<Float32Array>}
 */
export const embed = (passages, options) => inWorker("embed", { passages }, options);
