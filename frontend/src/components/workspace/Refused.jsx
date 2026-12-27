import ActionButton from "../pages/shared/ActionButton.jsx";
import AnswerTrace from "./AnswerTrace";

const MAX_IDEAS = 2;

/** Not an error: the honest answer when the documents don't cover a question. */
export default function Refused({ turn, isGuest, suggestions, isAsking, onAsk }) {
  const ideas = suggestions.filter((s) => s.question !== turn.question).slice(0, MAX_IDEAS);
  return (
    <div className="turn__more">
      <div className="refused">
        <p className="refused__answer">{turn.answer}</p>
        <p className="refused__hint">
          Try naming the document, team or topic, or{" "}
          <a href="#/library">check the library</a> to see what you can open.
          {!isGuest && " Something may exist that isn't shared with you."}
        </p>
        {ideas.length > 0 && (
          <div className="refused__ideas" role="group" aria-label="Questions that have an answer">
            {ideas.map((s) => (
              <ActionButton key={s.question} isSmall isUnavailable={isAsking} onClick={() => onAsk(s.question)}>
                {s.question}
              </ActionButton>
            ))}
          </div>
        )}
      </div>
      {turn.trace && <AnswerTrace trace={turn.trace} />}
    </div>
  );
}
