import { useEffect } from "react";
import { useReveal } from "../../hooks/useReveal.js";
import SourceChip from "../ui/SourceChip";
import AnswerText from "./AnswerText";
import AnswerTrace from "./AnswerTrace";
import ConflictNotice from "./ConflictNotice";

function Cited({ numbers, register, activeSource, onOpenSource }) {
  const cited = [...new Set(Object.values(numbers))];
  if (cited.length === 0) return <p className="turn__none">This answer cites no passages, so check it yourself.</p>;
  return (
    <div className="turn__sources" role="group" aria-label="Sources for this answer">
      {cited.map((n) => (
        <SourceChip
          key={n}
          number={n}
          label={register.find((s) => s.number === n)?.title}
          isActive={activeSource === n}
          onOpen={(e) => onOpenSource(n, e.currentTarget)}
        />
      ))}
    </div>
  );
}

export default function Answer({ turn, register, activeSource, onOpenSource, onRead }) {
  const { id, answer, isFresh, numbers, conflicts, trace } = turn;
  const { shown, done } = useReveal(answer, isFresh);

  useEffect(() => {
    if (done && isFresh) onRead(id);
  }, [done, isFresh, id, onRead]);

  return (
    <>
      <AnswerText text={shown} numbers={numbers} register={register} activeSource={activeSource} onOpenSource={onOpenSource} />
      {done && (
        <div className="turn__more">
          {conflicts.map((c) => (
            <ConflictNotice key={c.id} conflict={c} />
          ))}
          <Cited numbers={numbers} register={register} activeSource={activeSource} onOpenSource={onOpenSource} />
          {trace && <AnswerTrace trace={trace} />}
        </div>
      )}
    </>
  );
}
