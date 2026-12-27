import { parentPort, workerData } from "node:worker_threads";
import { chunkSections } from "../../src/ingest/chunker.js";
import { extractSections } from "../../src/ingest/extract.js";
import { HOSTILE_SHAPES } from "./hostile-shapes.js";

const plain = (text) => chunkSections([{ heading: null, page: null, text }]);
const wholeFile = async (text) => {
  const file = { buffer: Buffer.from(text), fileName: "a.md", maxCharacters: Infinity };
  return chunkSections(await extractSections(file).catch(refusal));
};
const READERS = { chunkSections: plain, wholeFile };

/** "That file is empty" is a fine answer to a megabyte of spaces. Anything else is a bug. */
function refusal(err) {
  if (err.status === 400) return [];
  throw err;
}

// Says which shape it is on before starting, because the parent can only watch the clock.
for (const [shape, build] of Object.entries(HOSTILE_SHAPES)) {
  const text = build();
  parentPort.postMessage({ shape, characters: text.length });
  await READERS[workerData.reader](text);
}
parentPort.postMessage({ isDone: true });
