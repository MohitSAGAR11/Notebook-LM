import { useEffect, useRef } from "react";
import { useElapsed } from "../../hooks/useElapsed.js";
import ActionButton from "../pages/shared/ActionButton.jsx";
import { Failed } from "../pages/shared/States.jsx";
import { RetryIcon, StopIcon } from "../ui/Icons";
import Answer from "./Answer";
import Passages from "./Passages";
import Refused from "./Refused";

const SLOW_AFTER_S = 8;
const VERY_SLOW_AFTER_S = 25;

function slowNote(seconds) {
  if (seconds >= VERY_SLOW_AFTER_S) return "The free server may be waking up, which can take a minute. You can stop and try again later.";
  if (seconds >= SLOW_AFTER_S) return "Still working. Free language models are sometimes slow to reply.";
  return null;
}

function Pending({ startedAt, onStop }) {
  const seconds = useElapsed(startedAt);
  const note = slowNote(seconds);
  return (
    <div className="pending">
      <p className="pending__line">
        <span className="pending__bars" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        Looking through your documents
        <span className="pending__time">{seconds}s</span>
      </p>
      {note && (
        <p className="pending__note" role="status">
          {note}
        </p>
      )}
      <button type="button" className="btn btn--plate btn--small" onClick={onStop}>
        <StopIcon size={14} /> Stop
      </button>
    </div>
  );
}

function Stopped({ isAsking, onRetry }) {
  return (
    <div className="turn__note">
      <p>You stopped this one before an answer came back.</p>
      <ActionButton isSmall isUnavailable={isAsking} onClick={onRetry}>
        <RetryIcon size={14} /> Ask again
      </ActionButton>
    </div>
  );
}

function Outcome({ turn, isGuest, suggestions, isAsking, onAsk, onAskAgain, onStop, ...reading }) {
  const retry = () => onAskAgain(turn.id);
  switch (turn.status) {
    case "pending":
      return <Pending startedAt={turn.startedAt} onStop={onStop} />;
    case "answered":
      return <Answer turn={turn} {...reading} />;
    case "refused":
      return <Refused turn={turn} isGuest={isGuest} suggestions={suggestions} isAsking={isAsking} onAsk={onAsk} />;
    case "passages":
      return <Passages turn={turn} isAsking={isAsking} onRetry={retry} {...reading} />;
    case "stopped":
      return <Stopped isAsking={isAsking} onRetry={retry} />;
    default:
      return (
        <Failed title="No answer this time" error={{ message: turn.error }} onRetry={retry} isRetryUnavailable={isAsking} />
      );
  }
}

export default function Turn({ turn, ...props }) {
  const questionRef = useRef(null);

  // Buttons such as "Ask again" and "Stop" vanish when pressed. Without this,
  // a keyboard user would be sent back to the top of the page.
  useEffect(() => {
    if (document.activeElement === document.body) questionRef.current?.focus({ preventScroll: true });
  }, [turn.status]);

  return (
    <>
      <h2 className="turn__q" ref={questionRef} tabIndex={-1}>
        {turn.question}
      </h2>
      <div className="turn__a">
        <Outcome turn={turn} {...props} />
      </div>
    </>
  );
}
