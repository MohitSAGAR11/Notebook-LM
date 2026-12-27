import { useRef, useState } from "react";
import { setConflictStatus } from "../../../lib/pagesApi.js";
import ActionButton from "../shared/ActionButton.jsx";
import { Failed } from "../shared/States.jsx";
import Tag from "../shared/Tag.jsx";
import { useRefocus } from "../shared/useRefocus.js";
import { useSubmit } from "../shared/useSubmit.js";
import { decisionOf, newerSentence, stageOf } from "./conflictView.js";
import Side from "./Side.jsx";

function Decide({ conflict, onChange }) {
  const { busy, run } = useSubmit();
  const [error, setError] = useState(null);
  const firstRef = useRef(null);
  const decided = decisionOf(conflict);
  useRefocus(firstRef, conflict.status);

  const mark = (status) => () => {
    setError(null);
    run(
      status,
      async (signal) => {
        const { conflict: next } = await setConflictStatus(conflict.id, status, signal);
        onChange(next);
      },
      setError,
    );
  };

  const choices = decided
    ? [{ status: "open", label: "Reopen", doing: "Reopening…" }]
    : [
        { status: "resolved", label: "Mark resolved", doing: "Saving…" },
        { status: "dismissed", label: "Dismiss", doing: "Saving…" },
      ];

  return (
    <>
      <div className="pg-actions">
        {choices.map((c, i) => (
          <ActionButton
            key={c.status}
            ref={i === 0 ? firstRef : undefined}
            isSmall
            isUnavailable={busy !== null}
            onClick={mark(c.status)}
          >
            {busy === c.status ? c.doing : c.label}
            <span className="visually-hidden">: {conflict.topic || conflict.summary}</span>
          </ActionButton>
        ))}
      </div>
      {error && <Failed title="That wasn't saved" error={error} />}
    </>
  );
}

export default function ConflictItem({ conflict, canDecide, onChange }) {
  const stage = stageOf(conflict);
  const decided = decisionOf(conflict);
  return (
    <li className={`pg-conflict${decided ? " is-decided" : ""}`}>
      <div className="pg-conflict__head">
        <h2 className="row__title">{conflict.topic || conflict.summary}</h2>
        <p className="pg-tags">
          {decided && <Tag tone={decided.tone}>{decided.label}</Tag>}
          <Tag tone={stage.tone}>{stage.label}</Tag>
        </p>
      </div>
      {conflict.topic && <p className="row__body">{conflict.summary}</p>}
      <div className="pg-pair">
        <Side conflict={conflict} side="a" />
        <Side conflict={conflict} side="b" />
      </div>
      <p className="pg-note">{newerSentence(conflict)}</p>
      <p className="pg-note">
        {stage.note}
        {stage.link && (
          <>
            {" "}
            <a className="pg-link" href={stage.link.href}>
              {stage.link.label}
            </a>
            .
          </>
        )}
      </p>
      {canDecide && <Decide conflict={conflict} onChange={onChange} />}
    </li>
  );
}
