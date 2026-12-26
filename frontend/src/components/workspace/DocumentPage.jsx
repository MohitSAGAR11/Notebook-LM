import { useCallback, useEffect, useRef, useState } from "react";
import { deleteDocument, getDocument } from "../../lib/api.js";
import { connectorLabel, placeLabel } from "../../lib/sources.js";
import { formatDate, plural, safeUrl } from "../pages/shared/format.js";
import { Failed, ResourceView } from "../pages/shared/States.jsx";
import { useResource } from "../pages/shared/useResource.js";
import { useSubmit } from "../pages/shared/useSubmit.js";
import AccessCard from "../shell/AccessCard";
import Columns from "../shell/Columns";
import { ArrowUpRight } from "../ui/Icons";
import AccessNote from "./AccessNote";
import { canDelete } from "./documentList.js";
import "./library.css";

const LIBRARY_HASH = "#/library";

function Delete({ document, onDeleted }) {
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState(null);
  const { busy, run } = useSubmit();

  const remove = async () => {
    setError(null);
    const isGone = await run("delete", (signal) => deleteDocument(document.id, signal), setError);
    if (isGone) onDeleted();
  };

  if (!isAsking) {
    return (
      <button type="button" className="btn btn--plate btn--small" onClick={() => setIsAsking(true)}>
        Delete this upload
      </button>
    );
  }
  return (
    <div className="delete" role="group" aria-label="Delete this upload?">
      <p>Delete “{document.title}” and its passages? This can&apos;t be undone.</p>
      <div className="pg-actions">
        <button type="button" className="btn btn--orange btn--small" onClick={remove} disabled={busy !== null}>
          {busy ? "Deleting…" : "Delete it"}
        </button>
        <button type="button" className="btn btn--plate btn--small" onClick={() => setIsAsking(false)} disabled={busy !== null} autoFocus>
          Keep it
        </button>
      </div>
      {error && <Failed title="It wasn't deleted" error={error} />}
    </div>
  );
}

function Facts({ document }) {
  const original = safeUrl(document.url);
  const date = formatDate(document.updatedAt);
  return (
    <div className="doc-facts">
      <p className="doc-row__facts">
        <span>{document.sourceName || connectorLabel(document.connector)}</span>
        <span>{date ? `Updated ${date}` : "No date"}</span>
        <span>{plural(document.chunkCount, "passage")}</span>
      </p>
      <AccessNote document={document} isFull />
      {original && (
        <a className="btn btn--plate btn--small" href={original} target="_blank" rel="noopener noreferrer">
          Open the original <ArrowUpRight size={14} />
          <span className="visually-hidden">(opens in a new tab)</span>
        </a>
      )}
    </div>
  );
}

function PassageItem({ passage, kind, isTarget }) {
  const ref = useRef(null);
  useEffect(() => {
    if (isTarget) ref.current?.scrollIntoView({ block: "center", behavior: "instant" });
  }, [isTarget]);
  return (
    <li ref={ref} className={`passage${isTarget ? " is-target" : ""}`}>
      <h2 className="passage__title">{placeLabel({ ...passage, kind })}</h2>
      {isTarget && <p className="passage__place">The passage you came from</p>}
      <p className="passage__text">{passage.text}</p>
    </li>
  );
}

function Reading({ data, passageId, onDeleted }) {
  const { document, passages } = data;
  useEffect(() => {
    window.document.title = `${document.title} · Notebook-LLM`;
  }, [document.title]);
  return (
    <>
      <h1 className="doc-title">{document.title}</h1>
      <Facts document={document} />
      {canDelete(document) && <Delete document={document} onDeleted={onDeleted} />}
      <ol className="passages">
        {passages.map((p) => (
          <PassageItem key={p.id} passage={p} kind={document.kind} isTarget={p.id === passageId} />
        ))}
      </ol>
    </>
  );
}

/** One document as the brain reads it: passage by passage. */
export default function DocumentPage({ user, documents, moveKey, id, passageId }) {
  const load = useCallback((signal) => getDocument(id, signal), [id]);
  const resource = useResource(load);

  const leave = () => {
    documents.reload();
    window.location.hash = LIBRARY_HASH;
  };

  return (
    <Columns aside={<AccessCard user={user} documents={documents} />} moveKey={moveKey} className="document">
      <a className="text-link" href={LIBRARY_HASH}>
        Back to the library
      </a>
      <ResourceView resource={resource} loading="Opening the document…" failedTitle="This document didn't open">
        {(data) => <Reading data={data} passageId={passageId} onDeleted={leave} />}
      </ResourceView>
    </Columns>
  );
}
