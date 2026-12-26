import { useRef, useState } from "react";
import { placeLabel } from "../../lib/sources.js";
import { useRefocus } from "../pages/shared/useRefocus.js";
import { QuoteIcon } from "../ui/Icons";

function Items({ register, activeSource, onOpenSource }) {
  if (register.length === 0) {
    return <p className="sources__empty">Passages that answers cite are listed here, numbered.</p>;
  }
  return (
    <ul className="sources__list">
      {register.map((s) => (
        <li key={s.chunkId}>
          <button
            type="button"
            className={`sources__item${activeSource === s.number ? " is-active" : ""}`}
            onClick={(e) => onOpenSource(s.number, e.currentTarget)}
          >
            <span className="chip__n">{s.number}</span>
            <span className="sources__text">
              <span className="sources__name">{s.title}</span>
              <span className="sources__place">{placeLabel(s)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function StartOver({ onClear }) {
  const [isAsking, setIsAsking] = useState(false);
  const askRef = useRef(null);
  useRefocus(askRef, isAsking);

  if (!isAsking) {
    return (
      <button type="button" className="access__link" ref={askRef} onClick={() => setIsAsking(true)}>
        Start a new conversation
      </button>
    );
  }
  const clear = () => {
    setIsAsking(false);
    onClear();
  };
  return (
    <div className="confirm" role="group" aria-label="Start a new conversation?">
      <p>This clears the questions, answers and sources on this page.</p>
      <div className="confirm__actions">
        <button type="button" className="btn btn--orange btn--small" onClick={clear}>
          Clear it
        </button>
        <button type="button" className="btn btn--small confirm__keep" onClick={() => setIsAsking(false)} autoFocus>
          Keep it
        </button>
      </div>
    </div>
  );
}

/** Every passage cited so far. The number is the same wherever that passage is cited. */
export default function SourceList({ register, activeSource, onOpenSource, onClear }) {
  const [isOpen, setIsOpen] = useState(false); // phones only: the list is folded there
  const isEmpty = register.length === 0 && !onClear;
  return (
    <section
      className={`sources${isOpen ? " is-open" : ""}${isEmpty ? " is-empty" : ""}`}
      aria-labelledby="sources-title"
    >
      <div className="sources__title">
        <span className="sources__badge" aria-hidden="true">
          <QuoteIcon size={14} />
        </span>
        <h2 id="sources-title">
          Sources <span className="sources__count">{register.length}</span>
        </h2>
        <button
          type="button"
          className="sources__toggle"
          onClick={() => setIsOpen((v) => !v)}
          aria-expanded={isOpen}
          aria-controls="sources-body"
        >
          {isOpen ? "Hide" : "Show"}
          <span className="visually-hidden"> sources</span>
        </button>
      </div>
      <div id="sources-body" className="sources__body">
        <Items register={register} activeSource={activeSource} onOpenSource={onOpenSource} />
        {onClear && <StartOver onClear={onClear} />}
      </div>
    </section>
  );
}
