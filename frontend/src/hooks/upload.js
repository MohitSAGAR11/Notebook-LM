// One upload at a time, kept apart from the page that started it, so closing
// the panel or leaving the library doesn't end it.
import { canSendAgain, validateFile } from "../lib/api.js";

export const IDLE = Object.freeze({ name: "idle" });
const ONE_AT_A_TIME = "That was more than one file. Send them one after another.";

/** idle; reading, preparing and sending here in the browser; saving on the server; done or failed. */
const IN_BROWSER = new Set(["reading", "preparing", "sending"]);

/** The server saves a file it has received whatever we do here, so from then on there is nothing left to cancel. */
export const canStop = ({ name }) => IN_BROWSER.has(name);
export const isUploading = (phase) => canStop(phase) || phase.name === "saving";

const refused = (error) => ({ name: "failed", error, file: null });

/**
 * @param {{ add: ReturnType<typeof import("../upload/addFile.js").createAdder>, onPhase: (phase: object) => void, onFiled: (document: object) => void }} deps
 */
export function createUploader({ add, onPhase, onFiled }) {
  let current = null;

  const run = (file, limits) => {
    const mine = { controller: new AbortController(), phase: IDLE };
    const show = (phase) => {
      if (current !== mine) return;
      mine.phase = phase;
      onPhase({ ...phase, file });
    };
    const finish = (phase) => {
      if (current !== mine) return false;
      current = null;
      onPhase(phase);
      return true;
    };

    current = mine;
    show({ name: "reading", page: 0, pages: null, progress: 0 });
    add(file, { limits, signal: mine.controller.signal, onPhase: show }).then(
      ({ document }) => finish({ name: "done", document }) && onFiled(document),
      (err) => {
        if (err.name === "AbortError") finish(IDLE);
        else finish({ name: "failed", error: err.message, file: canSendAgain(err) ? file : null });
      },
    );
  };

  return {
    /** @returns {boolean} false when nothing was started */
    start(files, limits) {
      if (current || files.length === 0) return false;
      const problem = files.length > 1 ? ONE_AT_A_TIME : validateFile(files[0], limits);
      if (problem) {
        onPhase(refused(problem));
        return false;
      }
      run(files[0], limits);
      return true;
    },
    isBusy: () => current !== null,
    cancel: () => current && canStop(current.phase) && current.controller.abort(),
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
