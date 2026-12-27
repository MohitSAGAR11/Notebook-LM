import { useRef, useState } from "react";
import { formatDateTime } from "../pages/shared/format.js";
import { useRefocus } from "../pages/shared/useRefocus.js";
import DeletePanel from "./DeletePanel";

/** A visit without an account: when it ends, and a way to end it now. */
export default function GuestBar({ user, onDeleteMe }) {
  const [isAsking, setIsAsking] = useState(false);
  const leaveRef = useRef(null);
  useRefocus(leaveRef, isAsking);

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
        <DeletePanel
          label="Delete your files and leave?"
          note={`Delete your files and this conversation now? Otherwise they are deleted on ${formatDateTime(user.guestExpiresAt)}.`}
          keep="Stay"
          failed="Your files weren't deleted"
          onDelete={onDeleteMe}
          onKeep={() => setIsAsking(false)}
        />
      )}
    </div>
  );
}
