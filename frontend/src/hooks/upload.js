// One upload at a time, kept apart from the page that started it, so closing
// the panel or leaving the library doesn't end it.
import { canSendAgain, validateFile } from "../lib/api.js";

export const IDLE = Object.freeze({ name: "idle" });
const ONE_AT_A_TIME = "That was more than one file. Send them one after another.";

/** idle, sending (real byte progress), reading (the server extracts and indexes), done or failed. */
export const isUploading = ({ name }) => name === "sending" || name === "reading";

const refused = (error) => ({ name: "failed", error, file: null });

/**
 * @param {{ upload: Function, onPhase: (phase: object) => void, onFiled: (document: object) => void, now?: () => number }} deps
 */
export function createUploader({ upload, onPhase, onFiled, now = Date.now }) {
  let current = null;

  const run = (file) => {
    const controller = new AbortController();
    let isSent = false;
    // The server indexes a file it has received whatever we do here, so from
    // then on there is nothing left to cancel.
    const mine = { controller, cancel: () => !isSent && controller.abort() };
    const isCurrent = () => current === mine;
    const finish = (phase) => {
      current = null;
      onPhase(phase);
    };

    current = mine;
    onPhase({ name: "sending", file, progress: 0 });
    upload(file, {
      signal: controller.signal,
      onProgress: (progress) => isCurrent() && !isSent && onPhase({ name: "sending", file, progress }),
      onSent: () => {
        if (!isCurrent()) return;
        isSent = true;
        onPhase({ name: "reading", file, since: now() });
      },
    }).then(
      ({ document }) => {
        if (!isCurrent()) return;
        finish({ name: "done", document });
        onFiled(document);
      },
      (err) => {
        if (!isCurrent()) return;
        if (err.name === "AbortError") finish(IDLE);
        else finish({ name: "failed", error: err.message, file: canSendAgain(err) ? file : null });
      },
    );
  };

  return {
    /** @returns {boolean} false when nothing was sent */
    start(files, limits) {
      if (current || files.length === 0) return false;
      const problem = files.length > 1 ? ONE_AT_A_TIME : validateFile(files[0], limits);
      if (problem) {
        onPhase(refused(problem));
        return false;
      }
      run(files[0]);
      return true;
    },
    isBusy: () => current !== null,
    cancel: () => current?.cancel(),
    /** The person left. A file the server already has is still added to their library. */
    close() {
      const stopped = current;
      current = null;
      stopped?.controller.abort();
    },
  };
}

/** How the upload ended, for someone who is no longer looking at the library. */
export function uploadNotice({ name, document, error }, drive = null) {
  if (drive?.status === "failed") return `Nothing was added from Google Drive. ${drive.error.message}`;
  if (name === "done") return `“${document.title}” is ready. Only you can see it.`;
  return name === "failed" ? `Your file wasn't added. ${error}` : null;
}
