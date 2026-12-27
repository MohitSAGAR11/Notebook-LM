import { useCallback, useState } from "react";
import { getPersonas } from "../../lib/api.js";
import { Failed } from "../pages/shared/States.jsx";
import { useResource } from "../pages/shared/useResource.js";
import { ChevronIcon } from "../ui/Icons";
import GuestBar from "./GuestBar";
import OwnAccount from "./OwnAccount";
import { useDismiss } from "./useDismiss.js";

function People({ user, switchingTo, onSwitch }) {
  const { status, data, error, reload } = useResource(getPersonas);
  if (status === "loading") return <p className="account__note">Loading the list…</p>;
  if (status === "failed") return <Failed title="The list didn't load" error={error} onRetry={reload} />;
  return (
    <ul className="account__list">
      {data.personas.map((p) => {
        const isCurrent = p.key === user.personaKey;
        return (
          <li key={p.key}>
            <button
              type="button"
              className="account__person"
              aria-current={isCurrent ? "true" : undefined}
              aria-disabled={isCurrent || Boolean(switchingTo)}
              onClick={() => !isCurrent && !switchingTo && onSwitch(p.key)}
            >
              <span className="account__name">{p.name}</span>
              <span className="account__title">
                {p.title}
                {isCurrent && " · you are here"}
                {switchingTo === p.key && " · switching…"}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function ViewAs({ session, onSwitch, onSignOut, onDismissError }) {
  const { user, switchingTo, error } = session;
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  const { boxRef, toggleRef } = useDismiss(isOpen, close);

  const dismiss = () => {
    onDismissError();
    toggleRef.current?.focus();
  };

  const onBlur = (e) => {
    if (e.relatedTarget && !boxRef.current?.contains(e.relatedTarget)) close();
  };

  return (
    <div className="account" ref={boxRef} onBlur={onBlur}>
      <button
        type="button"
        ref={toggleRef}
        className="account__toggle"
        aria-expanded={isOpen}
        aria-controls="view-as"
        onClick={() => setIsOpen((v) => !v)}
      >
        <span className="account__label">View as</span>
        <span className="account__who">{user.name}</span>
        <span className="account__chevron">
          <ChevronIcon size={16} />
        </span>
      </button>
      {/* A switch that failed stays in view after the list is closed. */}
      {(isOpen || error) && (
        <div className="account__panel">
          {error && (
            <Failed title={`You're still ${user.name}`} error={{ message: error }}>
              <button type="button" className="btn btn--plate btn--small" onClick={dismiss}>
                Dismiss
              </button>
            </Failed>
          )}
          {isOpen && (
            <div id="view-as" className="account__choices">
              <p className="account__note">
                The same question gets a different answer when you can see different documents.
              </p>
              <People user={user} switchingTo={switchingTo} onSwitch={onSwitch} />
              <button type="button" className="btn btn--plate btn--small btn--block" onClick={onSignOut}>
                Leave the demo
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Who you are, top right: a switch for demo people, a way out for everyone. */
export default function AccountBar({ session, onSwitch, onSignOut, onDeleteMe, onDismissError }) {
  const { user } = session;
  if (user.isGuest) return <GuestBar user={user} onDeleteMe={onDeleteMe} />;
  if (user.isDemo) {
    return <ViewAs session={session} onSwitch={onSwitch} onSignOut={onSignOut} onDismissError={onDismissError} />;
  }
  return <OwnAccount user={user} onSignOut={onSignOut} onDeleteMe={onDeleteMe} />;
}
