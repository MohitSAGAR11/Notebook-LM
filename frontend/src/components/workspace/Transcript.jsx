import { useEffect, useRef } from "react";
import { plural } from "../pages/shared/format.js";
import { ArrowUpRight, RetryIcon } from "../ui/Icons";
import Reveal from "../ui/Reveal";
import Turn from "./Turn";

function Carried({ carried, user, onAsk }) {
  return (
    <section className="carried" aria-labelledby="carried-title">
      <h2 id="carried-title" className="carried__label">
        You last asked, as {carried.from}
      </h2>
      <p className="carried__question">{carried.question}</p>
      <button type="button" className="btn btn--orange" onClick={() => onAsk(carried.question)}>
        <RetryIcon size={16} /> Ask again as {user.name}
      </button>
    </section>
  );
}

function reachLine(user, documents) {
  const who = user.title ? `You're ${user.name}, ${user.title}.` : `You're signed in as ${user.name || user.email}.`;
  const count = documents.data?.documents.length;
  if (count === undefined) return `${who} Answers only use documents you can open.`;
  if (count === 0) return `${who} There are no documents you can open yet, so there is nothing to answer from.`;
  return `${who} Answers only use the ${plural(count, "document")} you can open.`;
}

function Empty({ user, documents, carried, suggestions, onAsk }) {
  const others = suggestions.filter((s) => s.question !== carried?.question);
  return (
    <div className="empty">
      <h1 className="display display--l">
        <span>Ask the</span> <span className="dim">company</span>
      </h1>
      {carried && <Carried carried={carried} user={user} onAsk={onAsk} />}
      <p className="lede">
        {reachLine(user, documents)} New here?{" "}
        <a className="pg-link" href="#/guide">
          See how to use this site
        </a>
      </p>
      <ul className="list empty__starters" aria-label="Questions to try">
        {others.map((s, i) => (
          <Reveal as="li" key={s.question} delay={i * 70}>
            <button type="button" className="row" onClick={() => onAsk(s.question)}>
              <span className="row__title">{s.question}</span>
              {s.hint && <span className="row__body">{s.hint}</span>}
              <span className="row__arrow" aria-hidden="true">
                <ArrowUpRight size={18} />
              </span>
            </button>
          </Reveal>
        ))}
      </ul>
    </div>
  );
}

const wantsLessMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

export default function Transcript({ user, documents, carried, suggestions, turns, onAsk, ...turnProps }) {
  const lastRef = useRef(null);
  const lastId = turns.at(-1)?.id;
  const seenRef = useRef(lastId);

  // A new question goes to the top of the column and its answer grows below it.
  // Coming back from another page doesn't move anything.
  useEffect(() => {
    if (!lastId || lastId === seenRef.current) return;
    seenRef.current = lastId;
    lastRef.current?.scrollIntoView({ behavior: wantsLessMotion() ? "instant" : "smooth", block: "start" });
  }, [lastId]);

  if (turns.length === 0) {
    return <Empty user={user} documents={documents} carried={carried} suggestions={suggestions} onAsk={onAsk} />;
  }
  return (
    <>
      <h1 className="visually-hidden">Your questions and answers</h1>
      <ol className="transcript">
        {turns.map((turn) => (
          <li key={turn.id} className="turn" ref={turn.id === lastId ? lastRef : undefined}>
            <Turn turn={turn} suggestions={suggestions} onAsk={onAsk} {...turnProps} />
          </li>
        ))}
      </ol>
    </>
  );
}
