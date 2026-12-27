import { useRef, useState } from "react";
import { useElapsed } from "../../hooks/useElapsed.js";
import { isUploading } from "../../hooks/upload.js";
import { formatBytes, listExtensions } from "../../lib/api.js";
import { Failed, ResourceView } from "../pages/shared/States.jsx";
import { useRefocus } from "../pages/shared/useRefocus.js";
import { FileIcon, UploadIcon } from "../ui/Icons";
import DriveButton from "./DriveButton";

const SLOW_AFTER_S = 12;
const IN_PLACE = Object.freeze({ preventScroll: true });

function Dropzone({ limits, isUnavailable, onFiles }) {
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef(null);
  const drop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (!isUnavailable) onFiles([...e.dataTransfer.files]);
  };
  return (
    <>
      <button
        type="button"
        className={`dropzone${isDragging ? " is-dragging" : ""}`}
        aria-disabled={isUnavailable || undefined}
        onClick={() => !isUnavailable && inputRef.current?.click()}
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

function Steps({ phase }) {
  const isSending = phase.name === "sending";
  const elapsed = useElapsed(isSending ? null : phase.since);
  const percent = isSending ? Math.round(phase.progress * 100) : 100;
  return (
    <>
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
      {!isSending && (
        <p className="progress__note">
          {elapsed >= SLOW_AFTER_S && "Still working. Long files take a while on a small server. "}
          The file has arrived, so this can&apos;t be stopped. You can use the other pages meanwhile. To remove the
          file, delete it from the library afterwards.
        </p>
      )}
    </>
  );
}

function Progress({ phase, onCancel }) {
  return (
    <div className="progress">
      <div className="progress__file">
        <FileIcon />
        <span className="progress__name">{phase.file.name}</span>
        <span className="progress__size">{formatBytes(phase.file.size)}</span>
      </div>
      <Steps phase={phase} />
      {phase.name === "sending" && (
        <button type="button" className="btn btn--plate btn--block" onClick={onCancel}>
          Cancel
        </button>
      )}
    </div>
  );
}

function Choose({ config, upload, onSend }) {
  const { phase, drive } = upload;
  const { upload: limits, googleClientId, googlePicker } = config;
  const send = (files) => onSend(files, limits);
  return (
    <>
      <Dropzone limits={limits} isUnavailable={drive.isBusy} onFiles={send} />
      {googleClientId && googlePicker && <DriveButton config={config} drive={drive} />}
      {phase.name === "failed" && (
        <Failed
          title="Nothing was uploaded"
          error={{ message: phase.error }}
          onRetry={phase.file ? () => send([phase.file]) : undefined}
        />
      )}
    </>
  );
}

const STATUS = {
  sending: "Uploading your file.",
  reading: "Your file arrived. Reading and indexing it. This can't be stopped.",
};

/**
 * Upload form. The upload itself belongs to the app, see hooks/upload.js.
 * @param {{ config: object, upload: ReturnType<import("../../hooks/useUpload.js").useUpload>, next?: string }} props
 *   `next` says what to do once a file is ready
 */
export default function Intake({ config, upload, next = "" }) {
  const { phase, send, cancel } = upload;
  const panelRef = useRef(null);
  // Each step replaces the control that started it.
  useRefocus(panelRef, phase.name, IN_PLACE);

  const done = phase.name === "done" ? `“${phase.document.title}” is ready. Only you can see it. ${next}`.trim() : "";
  return (
    <div className="intake" role="group" aria-label="Upload a file" tabIndex={-1} ref={panelRef}>
      {isUploading(phase) ? (
        <Progress phase={phase} onCancel={cancel} />
      ) : (
        <ResourceView resource={config} loading="Checking the size limit…" failedTitle="Uploading isn't available">
          {(data) => <Choose config={data} upload={upload} onSend={send} />}
        </ResourceView>
      )}
      <p className="visually-hidden" role="status">
        {STATUS[phase.name] ?? done}
      </p>
      {done && (
        <p className="intake__done" aria-hidden="true">
          {done}
        </p>
      )}
      <p className="intake__privacy">
        To write an answer, your question and the matching passages are sent to an outside language model. Don&apos;t add
        anything secret.
      </p>
    </div>
  );
}
