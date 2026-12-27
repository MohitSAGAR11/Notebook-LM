import { useRef, useState } from "react";
import ActionButton from "../pages/shared/ActionButton.jsx";
import { formatDateTime } from "../pages/shared/format.js";
import { Failed } from "../pages/shared/States.jsx";
import { useRefocus } from "../pages/shared/useRefocus.js";
import { useSubmit } from "../pages/shared/useSubmit.js";

/** A visit without an account: when it ends, and a way to end it now. */
export default function GuestBar({ user, onEndVisit }) {
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState(null);
  const { busy, run } = useSubmit();
  const leaveRef = useRef(null);
  useRefocus(leaveRef, isAsking);

  const leave = () => {
    setError(null);
    run("leave", onEndVisit, setError);
  };

  return (
    <div className="account">
      <div className="account__visit">
        <span className="account__who">{user.name}</span>
        {!isAsking && (
          <button type="button" className="btn btn--plate btn--small" ref={leaveRef} onClick={() => setIsAsking(true)}>
            Delete and leave
          </button>
        )}
      </div>
      {isAsking && (
        <div className="account__panel" role="group" aria-label="Delete your files and leave?">
          <p className="account__note">
            Delete your files and this conversation now? Otherwise they are deleted on {formatDateTime(user.guestExpiresAt)}.
          </p>
          <ActionButton tone="orange" isSmall isUnavailable={busy !== null} onClick={leave}>
            {busy ? "Deleting…" : "Delete everything"}
          </ActionButton>
          <ActionButton isSmall isUnavailable={busy !== null} onClick={() => setIsAsking(false)} autoFocus>
            Stay
          </ActionButton>
          {error && <Failed title="Your files weren't deleted" error={error} />}
        </div>
      )}
    </div>
  );
}
