import { useRef } from "react";
import { isUploading } from "../../hooks/upload.js";
import { statusOf } from "../../upload/steps.js";
import { Failed, ResourceView } from "../pages/shared/States.jsx";
import { useRefocus } from "../pages/shared/useRefocus.js";
import DriveButton from "./DriveButton";
import Dropzone from "./Dropzone";
import UploadProgress from "./UploadProgress";

const IN_PLACE = Object.freeze({ preventScroll: true });

function Choose({ config, user, upload, onSend }) {
  const { phase, drive } = upload;
  const { upload: limits, googleClientId, googlePicker } = config;
  const { maxPages } = (user.isGuest && config.guest) || limits;
  const send = (files) => onSend(files, limits);
  return (
    <>
      <Dropzone limits={limits} maxPages={maxPages} isUnavailable={drive.isBusy} onFiles={send} />
      {googleClientId && googlePicker && <DriveButton config={config} drive={drive} />}
      {phase.name === "failed" && (
        <Failed
          title="Nothing was added"
          error={{ message: phase.error }}
          onRetry={phase.file ? () => send([phase.file]) : undefined}
        />
      )}
    </>
  );
}

/**
 * Upload form. The upload itself belongs to the app, see hooks/upload.js.
 * @param {{ config: object, user: object, upload: ReturnType<import("../../hooks/useUpload.js").useUpload>, next?: string }} props
 *   `next` says what to do once a file is ready
 */
export default function Intake({ config, user, upload, next = "" }) {
  const { phase, send, cancel } = upload;
  const panelRef = useRef(null);
  // Each step replaces the control that started it.
  useRefocus(panelRef, phase.name, IN_PLACE);

  const done = phase.name === "done" ? `“${phase.document.title}” is ready. Only you can see it. ${next}`.trim() : "";
  return (
    <div className="intake" role="group" aria-label="Upload a file" tabIndex={-1} ref={panelRef}>
      {isUploading(phase) ? (
        <UploadProgress phase={phase} onCancel={cancel} />
      ) : (
        <ResourceView resource={config} loading="Checking the size limit…" failedTitle="Uploading isn't available">
          {(data) => <Choose config={data} user={user} upload={upload} onSend={send} />}
        </ResourceView>
      )}
      <p className="visually-hidden" role="status">
        {done || statusOf(phase)}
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
