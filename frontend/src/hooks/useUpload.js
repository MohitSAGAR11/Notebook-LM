import { useCallback, useEffect, useState } from "react";
import { uploadDocument } from "../lib/api.js";
import { createUploader, IDLE } from "./upload.js";

/**
 * One person's upload. It lives above the pages, like the conversation.
 * @param {() => void} onFiled must be stable
 */
export function useUpload(onFiled) {
  const [phase, setPhase] = useState(IDLE);
  const [uploader] = useState(() => createUploader({ upload: uploadDocument, onPhase: setPhase, onFiled }));
  useEffect(() => () => uploader.close(), [uploader]);

  /** Put away the result of a finished upload. */
  const dismiss = useCallback(() => setPhase(IDLE), []);
  return { phase, send: uploader.start, cancel: uploader.cancel, dismiss };
}
