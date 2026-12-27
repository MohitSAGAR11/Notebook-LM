import { useState } from "react";
import ActionButton from "../pages/shared/ActionButton.jsx";
import { Failed } from "../pages/shared/States.jsx";
import { useSubmit } from "../pages/shared/useSubmit.js";

/**
 * Asks once more before everything of a person is deleted.
 * @param {{ label: string, note: string, keep: string, failed: string, onDelete: (signal: AbortSignal) => Promise<void>, onKeep: () => void }} props
 */
export default function DeletePanel({ label, note, keep, failed, onDelete, onKeep }) {
  const [error, setError] = useState(null);
  const { busy, run } = useSubmit();
  const remove = () => {
    setError(null);
    run("delete", onDelete, setError);
  };
  return (
    <div className="account__panel" role="group" aria-label={label}>
      <p className="account__note">{note}</p>
      <ActionButton tone="orange" isSmall isUnavailable={busy !== null} onClick={remove}>
        {busy ? "Deleting…" : "Delete everything"}
      </ActionButton>
      <ActionButton isSmall isUnavailable={busy !== null} onClick={onKeep} autoFocus>
        {keep}
      </ActionButton>
      {error && <Failed title={failed} error={error} />}
    </div>
  );
}
