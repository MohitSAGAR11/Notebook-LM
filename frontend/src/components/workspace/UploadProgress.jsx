import { canStop } from "../../hooks/upload.js";
import { useElapsed } from "../../hooks/useElapsed.js";
import { formatBytes } from "../../lib/api.js";
import { noteFor, progressOf, stepsOf } from "../../upload/steps.js";
import { FileIcon } from "../ui/Icons";

const STEP_CLASS = { done: "is-done", current: "is-current", waiting: "" };

function Steps({ phase }) {
  const elapsed = useElapsed(phase.since ?? null);
  const progress = progressOf(phase);
  return (
    <>
      <ol className="progress__steps">
        {stepsOf(phase, elapsed).map(({ label, value, state }) => (
          <li key={label} className={STEP_CLASS[state]}>
            <span>{label}</span>
            <span>{value}</span>
          </li>
        ))}
      </ol>
      <div
        className={`meter${progress === null ? " meter--busy" : ""}`}
        role="progressbar"
        aria-label="Progress of this step"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress === null ? undefined : Math.floor(progress * 100)}
      >
        <span style={progress === null ? undefined : { transform: `scaleX(${progress})` }} />
      </div>
      <p className="progress__note">{noteFor(phase, elapsed)}</p>
    </>
  );
}

/** How far a file has come. @param {{ phase: object, onCancel: () => void }} props see hooks/upload.js */
export default function UploadProgress({ phase, onCancel }) {
  return (
    <div className="progress">
      <div className="progress__file">
        <FileIcon />
        <span className="progress__name">{phase.file.name}</span>
        <span className="progress__size">{formatBytes(phase.file.size)}</span>
      </div>
      <Steps phase={phase} />
      {canStop(phase) && (
        <button type="button" className="btn btn--plate btn--block" onClick={onCancel}>
          Cancel
        </button>
      )}
    </div>
  );
}
