import { useLayoutEffect, useRef } from "react";
import { connectorLabel, placeLabel } from "../../lib/sources.js";
import ActionButton from "../pages/shared/ActionButton.jsx";
import { formatDate, plural, safeUrl } from "../pages/shared/format.js";
import { documentHref } from "../shell/routes.js";
import { ArrowRight, ArrowUpRight, CloseIcon } from "../ui/Icons";
import "./viewer.css";

function Facts({ source, usedIn }) {
  const facts = [
    ["Where", placeLabel(source)],
    ["Updated", formatDate(source.updatedAt) ?? "No date"],
    ["From", connectorLabel(source.connector)],
    ["Used in", plural(usedIn, "answer")],
  ];
  return (
    <dl className="viewer__facts">
      {facts.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Steps({ number, title, total, onStep }) {
  return (
    <div className="viewer__nav">
      <ActionButton isSmall isUnavailable={number <= 1} onClick={() => onStep(-1)}>
        <span className="flip" aria-hidden="true">
          <ArrowRight size={14} />
        </span>
        Previous
      </ActionButton>
      <span className="viewer__pos" role="status">
        <span className="visually-hidden">Source </span>
        {number} of {total}
        <span className="visually-hidden">: {title}</span>
      </span>
      <ActionButton isSmall isUnavailable={number >= total} onClick={() => onStep(1)}>
        Next <ArrowRight size={14} />
      </ActionButton>
    </div>
  );
}

/** One cited passage in full. A modal dialog, so the browser keeps focus inside and Escape closes it. */
export default function SourceViewer({ source, usedIn, total, onClose, onStep }) {
  const dialogRef = useRef(null);
  const headingRef = useRef(null);
  const original = safeUrl(source.url);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    headingRef.current.focus(); // only now: Previous and Next keep focus on themselves
    return () => dialog.close();
  }, []);

  // "close" also fires for the clean-up above, which may have opened it again.
  const onClosed = () => {
    if (!dialogRef.current?.open) onClose();
  };
  const onBackdrop = (e) => {
    if (e.target === dialogRef.current) onClose();
  };

  return (
    <dialog ref={dialogRef} className="viewer" aria-labelledby="viewer-title" onClose={onClosed} onClick={onBackdrop}>
      <div className="viewer__inner">
        <div className="viewer__bar">
          <h2 id="viewer-title" className="viewer__title" tabIndex={-1} ref={headingRef}>
            <span className="chip__n">{source.number}</span>
            <span className="visually-hidden">Source {source.number}: </span>
            <span>{source.title}</span>
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close source">
            <CloseIcon />
          </button>
        </div>
        <Facts source={source} usedIn={usedIn} />
        <div key={source.number} className="viewer__body" tabIndex={0} role="region" aria-label="Passage">
          <p className="viewer__sheet">{source.text}</p>
          <p className="viewer__links">
            <a href={documentHref(source.documentId, source.chunkId)}>Read the whole document</a>
            {original && (
              <a href={original} target="_blank" rel="noopener noreferrer">
                Open the original <ArrowUpRight size={14} />
                <span className="visually-hidden">(opens in a new tab)</span>
              </a>
            )}
          </p>
        </div>
        <Steps number={source.number} title={source.title} total={total} onStep={onStep} />
      </div>
    </dialog>
  );
}
