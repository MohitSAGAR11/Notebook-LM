import { useRef, useState } from "react";
import { deleteSource, syncSource } from "../../../lib/pagesApi.js";
import ActionButton from "../shared/ActionButton.jsx";
import { Failed } from "../shared/States.jsx";
import Tag from "../shared/Tag.jsx";
import { useRefocus } from "../shared/useRefocus.js";
import { useSubmit } from "../shared/useSubmit.js";
import {
  canManage,
  changesLine,
  connectorName,
  failedFiles,
  hiddenLine,
  lastSyncLine,
  restrictedLine,
  skippedLine,
  statusOf,
} from "./sourceForms.js";

function ConfirmDelete({ source, busy, onDelete, onKeep }) {
  return (
    <div className="pg-confirm" role="group" aria-labelledby={`confirm-${source.id}`}>
      <p id={`confirm-${source.id}`}>
        Remove “{source.name}”? Its documents can no longer be found here. Nothing is deleted in{" "}
        {connectorName(source)}.
      </p>
      <div className="pg-actions">
        {/* Focus starts on the safe choice. */}
        <ActionButton autoFocus isSmall isUnavailable={busy !== null} onClick={onKeep}>
          Keep it
        </ActionButton>
        <ActionButton tone="orange" isSmall isUnavailable={busy !== null} onClick={onDelete}>
          {busy === "delete" ? "Removing…" : "Remove it"}
        </ActionButton>
      </div>
    </div>
  );
}

function Manage({ source, onSynced, onDeleted }) {
  const { busy, run } = useSubmit();
  const [isConfirming, setIsConfirming] = useState(false);
  const [error, setError] = useState(null);
  const removeRef = useRef(null);
  useRefocus(removeRef, isConfirming);

  const attempt = (name, title, task) => {
    setError(null);
    run(name, task, (cause) => setError({ title, cause }));
  };
  const sync = () =>
    attempt("sync", "It wasn't synced", async (signal) => {
      const { source: next } = await syncSource(source.id, signal);
      onSynced(next);
    });
  const remove = () =>
    attempt("delete", "It wasn't removed", async (signal) => {
      await deleteSource(source.id, signal);
      onDeleted(source);
    });

  return (
    <>
      {isConfirming ? (
        <ConfirmDelete source={source} busy={busy} onDelete={remove} onKeep={() => setIsConfirming(false)} />
      ) : (
        <div className="pg-actions">
          <ActionButton isSmall isUnavailable={busy !== null || source.status === "syncing"} onClick={sync}>
            {busy === "sync" ? "Syncing…" : "Sync now"}
            <span className="visually-hidden">: {source.name}</span>
          </ActionButton>
          <ActionButton ref={removeRef} isSmall isUnavailable={busy !== null} onClick={() => setIsConfirming(true)}>
            Remove<span className="visually-hidden">: {source.name}</span>
          </ActionButton>
        </div>
      )}
      {error && <Failed title={error.title} error={error.cause} />}
    </>
  );
}

/** A sync can finish and still have failed on some files, so this looks at the error and not only the status. */
function Problem({ source }) {
  const hasFailed = source.status === "error";
  if (!hasFailed && !source.lastError) return null;
  const files = failedFiles(source);
  return (
    <Failed
      title={hasFailed ? "The last sync failed" : "The last sync had problems"}
      error={{ message: source.lastError || "No reason was recorded." }}
    >
      {hasFailed && <p>{hiddenLine(source)}</p>}
      {files.length > 0 && (
        <details className="pg-cite">
          <summary>Show the files</summary>
          <ul className="pg-failures">
            {files.map(({ id, reason, href }) => (
              <li key={id}>
                {reason}{" "}
                {href && (
                  <a className="pg-link pg-break" href={href} target="_blank" rel="noreferrer">
                    Open in Google Drive<span className="visually-hidden">: file {id} (opens a new tab)</span>
                  </a>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Failed>
  );
}

export default function SourceItem({ source, onSynced, onDeleted }) {
  const status = statusOf(source);
  const details = canManage(source)
    ? [changesLine(source.stats), skippedLine(source.stats), restrictedLine(source)].filter(Boolean)
    : [];
  return (
    <li className="pg-source">
      <div className="pg-conflict__head">
        <h3 className="row__title">{source.name}</h3>
        <p className="pg-tags">
          <Tag tone={status.tone}>{status.label}</Tag>
        </p>
      </div>
      <p className="pg-note">
        {connectorName(source)}
        {canManage(source) && ` · ${lastSyncLine(source)}`}
      </p>
      {details.map((line) => (
        <p key={line} className="pg-source__changes">
          {line}
        </p>
      ))}
      <Problem source={source} />
      {canManage(source) && <Manage source={source} onSynced={onSynced} onDeleted={onDeleted} />}
    </li>
  );
}
