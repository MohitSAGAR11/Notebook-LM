import { useCallback, useEffect, useState } from "react";
import { uploadDocument } from "../lib/api.js";
import { createUploader, IDLE, isUploading } from "./upload.js";
import { useDriveFile } from "./useDriveFile.js";

/**
 * One person's upload. It lives above the pages, like the conversation.
 * @param {() => void} onFiled must be stable
 */
export function useUpload(onFiled) {
  const [phase, setPhase] = useState(IDLE);
  const [uploader] = useState(() => createUploader({ upload: uploadDocument, onPhase: setPhase, onFiled }));
  useEffect(() => () => uploader.close(), [uploader]);

  const drive = useDriveFile((file, limits) => {
    if (uploader.isBusy()) throw new Error("Another file is still being added. Try again when it's done.");
    uploader.start([file], limits);
  });

  /** Put away the result of a finished upload. One that still runs stays. */
  const { dismiss: dismissDrive } = drive;
  const dismiss = useCallback(() => {
    setPhase((now) => (isUploading(now) ? now : IDLE));
    dismissDrive();
  }, [dismissDrive]);
  return { phase, drive, send: uploader.start, cancel: uploader.cancel, dismiss };
}
