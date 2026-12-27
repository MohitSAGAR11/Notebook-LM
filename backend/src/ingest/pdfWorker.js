import { parentPort, workerData } from "node:worker_threads";
import { FileProblem } from "../shared/fileProblems.js";
import { readPdf } from "./pdfText.js";

// Errors lose their class on the way out of a thread, so send what they mean.
function toProblem(err) {
  if (err instanceof FileProblem) return err.code;
  return err.name === "PasswordException" ? "locked" : "damaged";
}

try {
  parentPort.postMessage({ pages: await readPdf(workerData.data, workerData.limits) });
} catch (err) {
  parentPort.postMessage({ problem: toProblem(err), detail: `${err.name}: ${err.message}` });
}
