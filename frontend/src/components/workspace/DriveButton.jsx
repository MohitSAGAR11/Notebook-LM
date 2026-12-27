import ActionButton from "../pages/shared/ActionButton.jsx";
import { Failed } from "../pages/shared/States.jsx";
import { DriveIcon } from "../ui/Icons";

/**
 * "Add from Google Drive". Google's own window does the choosing.
 * @param {{ config: object, drive: ReturnType<import("../../hooks/useDriveFile.js").useDriveFile> }} props
 */
export default function DriveButton({ config, drive }) {
  const { status, name, error, isBusy, pick, prepare } = drive;
  return (
    <div className="drive">
      <ActionButton isUnavailable={isBusy} onClick={() => pick(config)} onPointerEnter={prepare} onFocus={prepare}>
        <DriveIcon size={18} /> Add from Google Drive
      </ActionButton>
      <p className="drive__note" role="status">
        {status === "choosing" && "Choose a file in Google's window."}
        {status === "fetching" && `Getting “${name}” from Google Drive…`}
        {!isBusy && status !== "choosing" && "You see only your own files there, and this site gets only the one you pick."}
      </p>
      {status === "failed" && <Failed title="Nothing was added from Google Drive" error={error} />}
    </div>
  );
}
