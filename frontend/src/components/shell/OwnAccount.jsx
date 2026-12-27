import { useCallback, useRef, useState } from "react";
import { useRefocus } from "../pages/shared/useRefocus.js";
import { ChevronIcon } from "../ui/Icons";
import DeletePanel from "./DeletePanel";
import { useDismiss } from "./useDismiss.js";

/** Someone signed in with Google: sign out, or delete the account and all that is in it. */
export default function OwnAccount({ user, onSignOut, onDeleteMe }) {
  const [view, setView] = useState("closed"); // closed | menu | delete
  const close = useCallback(() => setView("closed"), []);
  const { boxRef, toggleRef } = useDismiss(view === "menu", close);
  const deleteRef = useRef(null);
  useRefocus(deleteRef, view === "delete");

  return (
    <div className="account" ref={boxRef}>
      <button
        type="button"
        ref={toggleRef}
        className="account__toggle"
        aria-expanded={view !== "closed"}
        aria-disabled={view === "delete" || undefined} // closing would cut off a deletion halfway
        onClick={() => view !== "delete" && setView(view === "closed" ? "menu" : "closed")}
      >
        <span className="visually-hidden">Your account: </span>
        <span className="account__who">{user.name || user.email}</span>
        <span className="account__chevron">
          <ChevronIcon size={16} />
        </span>
      </button>
      {view === "menu" && (
        <div className="account__panel" role="group" aria-label="Your account">
          <p className="account__note">Signed in as {user.email}</p>
          <button type="button" className="btn btn--plate btn--small" onClick={onSignOut}>
            Sign out
          </button>
          <button type="button" className="btn btn--plate btn--small" ref={deleteRef} onClick={() => setView("delete")}>
            Delete my account
          </button>
        </div>
      )}
      {view === "delete" && (
        <DeletePanel
          label="Delete your account?"
          note="Delete your account, your files and your saved questions? This can't be undone."
          keep="Keep my account"
          failed="Your account wasn't deleted"
          onDelete={onDeleteMe}
          onKeep={() => setView("menu")}
        />
      )}
    </div>
  );
}
