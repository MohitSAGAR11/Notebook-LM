import { useCallback, useEffect, useRef, useState } from "react";
import { deleteDocument, getDocument } from "../../lib/api.js";
import { connectorLabel, placeLabel } from "../../lib/sources.js";
import { formatDate, plural, safeUrl } from "../pages/shared/format.js";
import ActionButton from "../pages/shared/ActionButton.jsx";
import { Failed, ResourceView } from "../pages/shared/States.jsx";
import { useRefocus } from "../pages/shared/useRefocus.js";
import { useResource } from "../pages/shared/useResource.js";
import { useSubmit } from "../pages/shared/useSubmit.js";
import AccessCard from "../shell/AccessCard";
import Columns from "../shell/Columns";
import { titleFor } from "../shell/routes.js";
import { ArrowUpRight } from "../ui/Icons";
import AccessNote from "./AccessNote";
import { canDelete } from "./documentList.js";
import { withEarlier, withLater } from "./stretches.js";
import "./library.css";

const LIBRARY_HASH = "#/library";
const PLAIN_TITLE = titleFor({ name: "document" });
const IN_PLACE = Object.freeze({ preventScroll: true });

function Delete({ document, onDeleted }) {
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState(null);
  const { busy, run } = useSubmit();
  const askRef = useRef(null);
  useRefocus(askRef, isAsking);

  const remove = async () => {
    setError(null);
    const isGone = await run("delete", (signal) => deleteDocument(document.id, signal), setError);
    if (isGone) onDeleted();
  };

  if (!isAsking) {
    return (
      <button type="button" className="btn btn--plate btn--small" ref={askRef} onClick={() => setIsAsking(true)}>
        Delete this upload
      </button>
    );
  }
  return (
    <div className="delete" role="group" aria-label="Delete this upload?">
      <p>Delete “{document.title}” and its passages? This can&apos;t be undone.</p>
      <div className="pg-actions">
        <ActionButton tone="orange" isSmall isUnavailable={busy !== null} onClick={remove}>
          {busy ? "Deleting…" : "Delete it"}
        </ActionButton>
        <ActionButton isSmall isUnavailable={busy !== null} onClick={() => setIsAsking(false)} autoFocus>
          Keep it
        </ActionButton>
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

/** The passages of a document. A long one starts near the passage someone came for, and shows more on request. */
function Passages({ data, passageId }) {
  const { document } = data;
  const [shown, setShown] = useState(data);
  const [error, setError] = useState(null);
  const { busy, run } = useSubmit();
  const listRef = useRef(null);
  const { passages, previous, next } = shown;
  useRefocus(listRef, passages.length, IN_PLACE); // the button that was pressed may be gone

  const add = (from, join) => {
    setError(null);
    const load = async (signal) => {
      const found = await getDocument(document.id, { from }, signal);
      if (!signal.aborted) setShown((now) => join(now, found));
    };
    run(from, load, setError);
  };
  const more = (label, from, join) =>
    from !== null && (
      <ActionButton isSmall isUnavailable={busy !== null} onClick={() => add(from, join)}>
        {busy === from ? "Fetching…" : label}
      </ActionButton>
    );
  return (
    <>
      {passages.length < document.chunkCount && (
        <p className="pg-count" role="status">
          Passages {passages[0].index + 1} to {passages.at(-1).index + 1} of {document.chunkCount.toLocaleString("en")}
        </p>
      )}
      {more("Show earlier passages", previous, withEarlier)}
      <ol className="passages" ref={listRef} tabIndex={-1}>
        {passages.map((p) => (
          <PassageItem key={p.id} passage={p} kind={document.kind} isTarget={p.id === passageId} />
        ))}
      </ol>
      {more("Show later passages", next, withLater)}
      {error && <Failed title="The other passages didn't load" error={error} />}
    </>
  );
}

function Reading({ data, passageId, onDeleted }) {
  const { document } = data;
  useEffect(() => {
    window.document.title = `${document.title} · Notebook-LLM`;
    // The next person may not know this document exists, so its name can't stay in the tab.
    return () => {
      window.document.title = PLAIN_TITLE;
    };
  }, [document.title]);
  return (
    <>
      <h1 className="doc-title">{document.title}</h1>
      <Facts document={document} />
      {canDelete(document) && <Delete document={document} onDeleted={onDeleted} />}
      {data.passages.length > 0 && <Passages data={data} passageId={passageId} />}
    </>
  );
}

/** One document as the brain reads it: passage by passage. */
export default function DocumentPage({ user, documents, moveKey, id, passageId, onDeleted }) {
  const load = useCallback((signal) => getDocument(id, { passage: passageId }, signal), [id, passageId]);
  const resource = useResource(load);

  const leave = () => {
    onDeleted();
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
