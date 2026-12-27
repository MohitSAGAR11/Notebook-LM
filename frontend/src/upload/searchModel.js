import { Tokenizer } from "@huggingface/tokenizers";
import * as ort from "onnxruntime-web/wasm";
import { FileProblem } from "../../../backend/src/shared/fileProblems.js";
import { SEARCH_MODEL, VECTOR_LENGTH } from "../../../backend/src/shared/searchModel.js";
import { averages, toBatches } from "./batches.js";
import { loadModelFiles } from "./modelFiles.js";

/**
 * Turns texts into vectors with the same model as the server. It keeps one
 * processor core busy, so it belongs in a worker: see worker.js.
 * @param {(fraction: number) => void} onProgress while the files are loading
 * @returns {Promise<(texts: string[], onProgress: (fraction: number) => void) => Promise<Float32Array>>}
 */
export async function openSearchModel(onProgress) {
  const { model, tokenizer: words, tokenizerConfig, engine } = await loadModelFiles({ onProgress });
  const tokenizer = new Tokenizer(parse(words), parse(tokenizerConfig));
  // More threads need headers that would cut the page off from Google's sign-in
  // window. More workers are no help either: four were slower than one.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = engine;
  const session = await ifPossible(() => ort.InferenceSession.create(model, { executionProviders: ["wasm"] }));

  return async (texts, onDone) => {
    const tokens = texts.map((text) => tokenizer.encode(text).ids.slice(0, SEARCH_MODEL.maxTokens));
    const total = tokens.reduce((sum, { length }) => sum + length, 0);
    const vectors = new Float32Array(texts.length * VECTOR_LENGTH);
    let done = 0;
    onDone(0);
    for (const batch of toBatches(tokens.map(({ length }) => length))) {
      const found = await ifPossible(() => run(session, batch.map((i) => tokens[i])));
      batch.forEach((i, row) => vectors.set(found[row], i * VECTOR_LENGTH));
      done += batch.reduce((sum, i) => sum + tokens[i].length, 0);
      onDone(done / total);
    }
    return vectors;
  };
}

const parse = (bytes) => JSON.parse(new TextDecoder().decode(bytes));

/** The engine's own errors, from a browser without WebAssembly or a device without memory, are written for developers. */
async function ifPossible(work) {
  try {
    return await work();
  } catch (cause) {
    throw new FileProblem("cant_prepare", { cause });
  }
}

/** @param {number[][]} batch the tokens of each passage */
async function run(session, batch) {
  const counts = batch.map(({ length }) => length);
  const width = Math.max(...counts);
  const table = () => new BigInt64Array(batch.length * width);
  const [ids, mask] = [table(), table()];
  batch.forEach((tokens, row) => {
    tokens.forEach((id, i) => {
      ids[row * width + i] = BigInt(id);
      mask[row * width + i] = 1n;
    });
  });
  const tensor = (values) => new ort.Tensor("int64", values, [batch.length, width]);
  const output = await session.run({ input_ids: tensor(ids), attention_mask: tensor(mask), token_type_ids: tensor(table()) });
  const { last_hidden_state: words } = output;
  const found = averages(words.data, { counts, width, size: VECTOR_LENGTH });
  words.dispose();
  return found;
}
