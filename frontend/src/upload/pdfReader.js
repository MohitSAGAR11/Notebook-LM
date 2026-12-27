// The PDF library with its own thread. Loaded only when somebody picks a PDF.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import PdfThread from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker";
import { FileProblem } from "../../../backend/src/shared/fileProblems.js";
import { notLoaded } from "./loadPart.js";
import { readPdf } from "./readPdf.js";

export function openReader() {
  const port = new PdfThread({ name: "pdf" });
  // The library doesn't notice when its thread can't be fetched or breaks down, and would wait for ever.
  const broken = new Promise((_, reject) => {
    port.onerror = ({ message }) => reject(message ? new FileProblem("damaged", { cause: message }) : notLoaded());
  });
  return {
    readWith: (file, options) => Promise.race([readPdf(file, { pdfjs, port, ...options }), broken]),
    close: () => port.terminate(),
  };
}
