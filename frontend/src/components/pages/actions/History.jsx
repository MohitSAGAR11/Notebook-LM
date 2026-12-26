import ActionButton from "../shared/ActionButton.jsx";
import { formatDateTime } from "../shared/format.js";
import { Empty } from "../shared/States.jsx";
import Tag from "../shared/Tag.jsx";
import { channelLabel, DEMO_NOTICE, isOpen, statusOf } from "./actionRules.js";
import { hasEdits } from "./draftEdits.js";

function Entry({ action, isCurrent, isUnsaved, isBusy, onOpen }) {
  const status = statusOf(action);
  const when = action.sentAt ?? action.createdAt;
  const text = action.approvedText ?? action.draft;
  return (
    <li className="pg-past">
      <h3 className="pg-past__title">{action.question}</h3>
      <p className="pg-tags">
        <Tag tone={status.tone}>{status.label}</Tag>
        {action.isSimulated && <Tag>{DEMO_NOTICE}</Tag>}
        {isUnsaved && <Tag tone="orange">Changes not saved</Tag>}
      </p>
      <p className="pg-note">
        {channelLabel(action.channelName)} · {formatDateTime(when) ?? "Date not recorded"}
      </p>
      {action.error && <p className="pg-past__error">{action.error}</p>}
      {isOpen(action) ? (
        !isCurrent && (
          <ActionButton isSmall isUnavailable={isBusy} onClick={() => onOpen(action.id)}>
            Open this draft<span className="visually-hidden">: {action.question}</span>
          </ActionButton>
        )
      ) : (
        <details className="pg-cite">
          <summary>{action.approvedText ? "Show the approved text" : "Show the draft"}</summary>
          <p className="pg-cite__text">{text}</p>
        </details>
      )}
    </li>
  );
}

export default function History({ actions, currentId, edits, isBusy, onOpen }) {
  return (
    <section className="pg-section" aria-labelledby="history-title">
      <h2 id="history-title" className="pg-h2">
        Your replies
      </h2>
      {actions.length === 0 ? (
        <Empty title="Nothing here yet">Drafts you make, approve or reject are listed here.</Empty>
      ) : (
        <ul className="pg-list">
          {actions.map((a) => (
            <Entry
              key={a.id}
              action={a}
              isCurrent={a.id === currentId}
              isUnsaved={hasEdits(edits, a)}
              isBusy={isBusy}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
