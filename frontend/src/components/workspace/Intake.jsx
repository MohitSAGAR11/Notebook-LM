import { useEffect, useRef, useState } from "react";
import { useElapsed } from "../../hooks/useElapsed.js";
import { canSendAgain, formatBytes, listExtensions, uploadDocument, validateFile } from "../../lib/api.js";
import { Failed } from "../pages/shared/States.jsx";
import { FileIcon, UploadIcon } from "../ui/Icons";

const SLOW_AFTER_S = 12;
const IDLE = { name: "idle" };
const ONE_AT_A_TIME = "That was more than one file. Send them one after another.";

/**
 * One upload at a time, which is also the server's rule: idle, sending (real
 * byte progress), reading (the server extracts, splits and indexes), then done
 * or failed.
 */
function useUpload(limits, onFiled) {
  const [phase, setPhase] = useState(IDLE);
  const controllerRef = useRef(null);
  useEffect(() => () => controllerRef.current?.abort(), []);

  const send = async (files) => {
    const [file] = files;
    if (!file) return;
    const problem = files.length > 1 ? ONE_AT_A_TIME : validateFile(file, limits);
    if (problem) {
      setPhase({ name: "failed", error: problem });
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    setPhase({ name: "sending", file, progress: 0 });
    try {
      const { document } = await uploadDocument(file, {
        signal: controller.signal,
        onProgress: (progress) => setPhase((cur) => (cur.name === "sending" ? { ...cur, progress } : cur)),
        onSent: () => setPhase({ name: "reading", file, since: Date.now() }),
      });
      if (controller.signal.aborted) return;
      setPhase({ name: "done", document });
      onFiled(document);
    } catch (err) {
      if (err.name === "AbortError") setPhase(IDLE);
      else setPhase({ name: "failed", error: err.message, file: canSendAgain(err) ? file : null });
    }
  };

  return { phase, send, cancel: () => controllerRef.current?.abort() };
}

function Dropzone({ limits, onFiles }) {
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef(null);
  const drop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    onFiles([...e.dataTransfer.files]);
  };
  return (
    <>
      <button
        type="button"
        className={`dropzone${isDragging ? " is-dragging" : ""}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={drop}
      >
        <span className="dropzone__icon">
          <UploadIcon size={22} />
        </span>
        <span className="dropzone__main">{isDragging ? "Let go to upload" : "Drop a file here, or choose one"}</span>
        <span className="dropzone__terms">
          {listExtensions(limits.extensions)}, up to {formatBytes(limits.maxBytes)}
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={limits.extensions.join(",")}
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          onFiles([...e.target.files]);
          e.target.value = "";
        }}
      />
    </>
  );
}

function Progress({ phase, onCancel }) {
  const isSending = phase.name === "sending";
  const elapsed = useElapsed(isSending ? null : phase.since);
  const percent = isSending ? Math.round(phase.progress * 100) : 100;
  return (
    <div className="progress">
      <div className="progress__file">
        <FileIcon />
        <span className="progress__name">{phase.file.name}</span>
        <span className="progress__size">{formatBytes(phase.file.size)}</span>
      </div>
      <ol className="progress__steps">
        <li className={isSending ? "is-current" : "is-done"}>
          <span>Uploading</span>
          <span>{isSending ? `${percent}%` : "Done"}</span>
        </li>
        <li className={isSending ? "" : "is-current"}>
          <span>Reading, splitting and indexing</span>
          <span>{isSending ? "Waiting" : `${elapsed}s`}</span>
        </li>
      </ol>
      <div
        className={`meter${isSending ? "" : " meter--busy"}`}
        role="progressbar"
        aria-label={isSending ? "Upload progress" : "Indexing in progress"}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={isSending ? percent : undefined}
      >
        <span style={isSending ? { transform: `scaleX(${phase.progress})` } : undefined} />
      </div>
      {!isSending && elapsed >= SLOW_AFTER_S && (
        <p className="progress__note">Still working. Long files take a while on a small server.</p>
      )}
      <button type="button" className="btn btn--plate btn--block" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

const STATUS = {
  sending: "Uploading your file.",
  reading: "Your file arrived. Reading and indexing it.",
};

/**
 * Upload form.
 * @param {{ limits: { maxBytes: number, extensions: string[] }, onFiled: (document: object) => void }} props
 */
export default function Intake({ limits, onFiled }) {
  const { phase, send, cancel } = useUpload(limits, onFiled);
  const isBusy = phase.name === "sending" || phase.name === "reading";
  const done = phase.name === "done" ? `“${phase.document.title}” is ready. Only you can see it.` : "";
  return (
    <div className="intake">
      {isBusy ? <Progress phase={phase} onCancel={cancel} /> : <Dropzone limits={limits} onFiles={send} />}
      <p className="visually-hidden" role="status">
        {STATUS[phase.name] ?? done}
      </p>
      {done && (
        <p className="intake__done" aria-hidden="true">
          {done}
        </p>
      )}
      {phase.name === "failed" && (
        <Failed
          title="Nothing was uploaded"
          error={{ message: phase.error }}
          onRetry={phase.file ? () => send([phase.file]) : undefined}
        />
      )}
    </div>
  );
}
