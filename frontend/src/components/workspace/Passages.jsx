import { placeLabel } from "../../lib/sources.js";
import ActionButton from "../pages/shared/ActionButton.jsx";
import { RetryIcon } from "../ui/Icons";
import AnswerTrace from "./AnswerTrace";
import ConflictNotice from "./ConflictNotice";
import { NO_ANSWER } from "./announce.js";
import "./library.css";

/** What we show when no language model could write an answer: the passages themselves. */
export default function Passages({ turn, register, isAsking, onOpenSource, onRetry }) {
  const found = [...new Set(Object.values(turn.numbers))].map((n) => register.find((s) => s.number === n));
  return (
    <div className="turn__more">
      <p className="turn__note">{turn.answer || NO_ANSWER}</p>
      {turn.conflicts.map((c) => (
        <ConflictNotice key={c.id} conflict={c} />
      ))}
      <ol className="passages">
        {found.map((s) => (
          <li key={s.chunkId} className="passage">
            <p className="passage__head">
              <span className="chip__n">{s.number}</span>
              <span>
                <span className="passage__title">{s.title}</span>
                <span className="passage__place">{placeLabel(s)}</span>
              </span>
            </p>
            <p className="passage__text">{s.text}</p>
            <button type="button" className="btn btn--plate btn--small" onClick={(e) => onOpenSource(s.number, e.currentTarget)}>
              Open source {s.number}
            </button>
          </li>
        ))}
      </ol>
      <div className="turn__retry">
        <ActionButton isSmall isUnavailable={isAsking} onClick={onRetry}>
          <RetryIcon size={14} /> Ask again
        </ActionButton>
      </div>
      {turn.trace && <AnswerTrace trace={turn.trace} usedLabel="Shown here" />}
    </div>
  );
}
