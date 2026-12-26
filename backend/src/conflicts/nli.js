/**
 * A small natural-language-inference model, run locally. For a pair of
 * sentences it says whether the second contradicts, follows from or is
 * unrelated to the first. About 90 MB, so it belongs in the nightly job and
 * never on the small web server.
 */
import { availableParallelism } from "node:os";
import { AutoModelForSequenceClassification, AutoTokenizer, softmax } from "@huggingface/transformers";
import { SMALL_SESSION } from "../embedder.js";

export const NLI_MODEL = "Xenova/nli-deberta-v3-xsmall";
const LABELS = ["contradiction", "entailment", "neutral"];
const BATCH_SIZE = 8;

// ONNX Runtime starts a thread per core, and idle ones spin. That slows a small
// model down on a busy machine.
const MAX_THREADS = 4;
const SESSION = Object.freeze({
  ...SMALL_SESSION,
  session_options: {
    ...SMALL_SESSION.session_options,
    intraOpNumThreads: Math.min(MAX_THREADS, availableParallelism()),
  },
});

/** @returns {{ model: string, score(pairs: { premise: string, hypothesis: string }[]): Promise<{ contradiction: number, entailment: number, neutral: number }[]> }} */
export function createNli({ modelId = NLI_MODEL } = {}) {
  let loading = null;
  const load = () => {
    loading ??= loadModel(modelId).catch((err) => {
      loading = null; // allow a retry
      throw new Error(`Could not load the contradiction model: ${err.message}`, { cause: err });
    });
    return loading;
  };

  return {
    model: modelId,
    async score(pairs) {
      const { tokenizer, model, order } = await load();
      const scores = [];
      for (let i = 0; i < pairs.length; i += BATCH_SIZE) {
        const batch = pairs.slice(i, i + BATCH_SIZE);
        const inputs = tokenizer(
          batch.map((p) => p.premise),
          { text_pair: batch.map((p) => p.hypothesis), padding: true, truncation: true },
        );
        const { logits } = await model(inputs);
        scores.push(...logits.tolist().map((row) => toScores(softmax(row), order)));
      }
      return scores;
    },
  };
}

async function loadModel(modelId) {
  const [tokenizer, model] = await Promise.all([
    AutoTokenizer.from_pretrained(modelId),
    AutoModelForSequenceClassification.from_pretrained(modelId, SESSION),
  ]);
  return { tokenizer, model, order: labelOrder(model.config.id2label) };
}

/**
 * Where each label sits in the model's output. Read from the model's own
 * config, because NLI models disagree on the order and a wrong guess would
 * silently report agreement as contradiction.
 */
export function labelOrder(id2label) {
  const byName = Object.fromEntries(Object.entries(id2label).map(([id, name]) => [name.toLowerCase(), Number(id)]));
  const missing = LABELS.filter((label) => byName[label] === undefined);
  if (missing.length > 0) throw new Error(`The model has no ${missing.join(" or ")} label.`);
  return byName;
}

const toScores = (probabilities, order) =>
  Object.fromEntries(LABELS.map((label) => [label, probabilities[order[label]]]));
