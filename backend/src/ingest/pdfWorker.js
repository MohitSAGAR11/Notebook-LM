import { parentPort, workerData } from "node:worker_threads";
import { PdfLimitError, readPages } from "./pdfText.js";

// Errors lose their class on the way out of a thread, so send what they mean.
function toProblem(err) {
  if (err instanceof PdfLimitError) return err.limit;
  return err.name === "PasswordException" ? "locked" : "damaged";
}

try {
  parentPort.postMessage({ pages: await readPages(workerData.data, workerData.limits) });
} catch (err) {
  parentPort.postMessage({ problem: toProblem(err), detail: `${err.name}: ${err.message}` });
}
