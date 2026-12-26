import { placeLabel } from "../../lib/sources.js";
import { RetryIcon } from "../ui/Icons";
import AnswerTrace from "./AnswerTrace";
import "./library.css";

/** What we show when no language model could write an answer: the passages themselves. */
export default function Passages({ turn, register, onOpenSource, onRetry }) {
  const found = [...new Set(Object.values(turn.numbers))].map((n) => register.find((s) => s.number === n));
  return (
    <div className="turn__more">
      <p className="turn__note">
        No language model is free right now, so there is no written answer. These are the passages that match your
        question best.
      </p>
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
      <button type="button" className="btn btn--plate btn--small turn__retry" onClick={onRetry}>
        <RetryIcon size={14} /> Try for a written answer
      </button>
      {turn.trace && <AnswerTrace trace={turn.trace} usedLabel="Shown here" />}
    </div>
  );
}
