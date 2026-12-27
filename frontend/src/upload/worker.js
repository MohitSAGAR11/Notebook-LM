// Does the slow work of an upload away from the page, which would stand still meanwhile.
import { textToEmbed } from "../../../backend/src/shared/passages.js";
import { cutFile } from "./cutFile.js";
import { loadPart } from "./loadPart.js";

const TASKS = {
  cut: (input) => cutFile(input),

  embed: async ({ passages }, report) => {
    const { openSearchModel } = await loadPart(() => import("./searchModel.js")); // short files never need it
    const makeVectors = await openSearchModel((fraction) => report({ step: "model", fraction }));
    return makeVectors(passages.map(textToEmbed), (fraction) => report({ step: "passages", fraction }));
  },
};

self.onmessage = async ({ data: { task, input } }) => {
  try {
    const result = await TASKS[task](input, (progress) => self.postMessage({ progress }));
    self.postMessage({ result }, result instanceof Float32Array ? [result.buffer] : []);
  } catch ({ name, code, message }) {
    self.postMessage({ error: { name, code, message } }); // an error itself would arrive without its code
  }
};
