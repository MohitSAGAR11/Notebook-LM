import { useMemo, useState } from "react";
import { isUploading } from "../../hooks/upload.js";
import { getConfig } from "../../lib/api.js";
import { GUEST } from "../../lib/session.js";
import { connectorLabel } from "../../lib/sources.js";
import { formatDate, plural } from "../pages/shared/format.js";
import { Empty, ResourceView } from "../pages/shared/States.jsx";
import { useResource } from "../pages/shared/useResource.js";
import AccessCard from "../shell/AccessCard";
import Columns from "../shell/Columns";
import { askAsHref, documentHref } from "../shell/routes.js";
import { ArrowUpRight, ChevronIcon, UploadIcon } from "../ui/Icons";
import AccessNote from "./AccessNote";
import Intake from "./Intake";
import { byNewest, filterDocuments, sourceNames } from "./documentList.js";
import "./library.css";

function Upload({ user, upload }) {
  const { phase } = upload;
  // Back from another page: show how the upload is doing.
  const [isOpen, setIsOpen] = useState(phase.name !== "idle");
  const config = useResource(getConfig);
  return (
    <div className="upload">
      <button
        type="button"
        className="btn btn--orange"
        aria-expanded={isOpen}
        aria-controls="upload-panel"
        onClick={() => setIsOpen((v) => !v)}
      >
        <UploadIcon size={16} /> Upload a file
        <span className={`upload__chevron${isOpen ? " is-open" : ""}`}>
          <ChevronIcon size={16} />
        </span>
      </button>
      {!isOpen && isUploading(phase) && <p className="pg-note">“{phase.file.name}” is still being added.</p>}
      <div id="upload-panel" hidden={!isOpen}>
        <Intake config={config} user={user} upload={upload} />
      </div>
    </div>
  );
}

function ReadOnly({ onSignOut }) {
  const { googleClientId, guest } = useResource(getConfig).data ?? {};
  return (
    <p className="pg-banner">
      Demo people can read, but not upload.
      {guest && (
        <>
          {" "}
          To ask about your own file,{" "}
          <a className="text-link" href={askAsHref(GUEST)}>
            try it without an account
          </a>
          .
        </>
      )}
      {googleClientId && (
        <>
          {" "}
          To keep your files here,{" "}
          <button type="button" className="text-link" onClick={onSignOut}>
            sign in with your account
          </button>
          .
        </>
      )}
    </p>
  );
}

function Row({ document }) {
  const date = formatDate(document.updatedAt);
  return (
    <li>
      <a className="row doc-row" href={documentHref(document.id)}>
        <span className="row__title">{document.title}</span>
        <span className="doc-row__facts">
          <span>{document.sourceName || connectorLabel(document.connector)}</span>
          <span>{date ? `Updated ${date}` : "No date"}</span>
          <span>{plural(document.chunkCount, "passage")}</span>
        </span>
        <AccessNote document={document} />
        <span className="row__arrow" aria-hidden="true">
          <ArrowUpRight size={18} />
        </span>
      </a>
    </li>
  );
}

function Filters({ filter, names, onChange }) {
  return (
    <div className="filters" role="search">
      <div>
        <label className="field-label" htmlFor="library-text">
          Find a document
        </label>
        <input
          id="library-text"
          className="text-field"
          type="search"
          value={filter.text}
          placeholder="Title, source or team"
          onChange={(e) => onChange({ ...filter, text: e.target.value })}
        />
      </div>
      <div>
        <label className="field-label" htmlFor="library-source">
          Source
        </label>
        <select
          id="library-source"
          className="text-field"
          value={filter.source}
          onChange={(e) => onChange({ ...filter, source: e.target.value })}
        >
          <option value="">All sources</option>
          {names.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </div>
    </div>
  );
}

const NO_FILTER = { text: "", source: "" };

function Documents({ documents, user }) {
  const [filter, setFilter] = useState(NO_FILTER);
  const sorted = useMemo(() => byNewest(documents), [documents]);
  const shown = filterDocuments(sorted, filter);

  if (documents.length === 0) {
    return (
      <Empty title="Nothing here yet">
        {user.isGuest ? "Upload a file, then ask about it." : "No document has been shared with you, so there is nothing to answer from."}
      </Empty>
    );
  }
  return (
    <>
      <Filters filter={filter} names={sourceNames(documents)} onChange={setFilter} />
      <p className="pg-count" role="status">
        {shown.length === documents.length
          ? plural(documents.length, "document")
          : `${shown.length} of ${plural(documents.length, "document")}`}
      </p>
      {shown.length === 0 ? (
        <Empty title="No match">
          <button type="button" className="text-link" onClick={() => setFilter(NO_FILTER)}>
            Clear the filters
          </button>
        </Empty>
      ) : (
        <ul className="pg-list">
          {shown.map((d) => (
            <Row key={d.id} document={d} />
          ))}
        </ul>
      )}
    </>
  );
}

/** Every document this person can open, and nothing about the ones they can't. */
export default function Library({ user, documents, upload, moveKey, onSignOut }) {
  return (
    <Columns aside={<AccessCard user={user} documents={documents} isInLibrary />} moveKey={moveKey} className="library">
      <h1 className="display display--l">
        <span>What you</span> <span className="dim">can see</span>
      </h1>
      <p className="lede">Every document answers can use when you ask. Anything not shared with you isn&apos;t listed.</p>
      {user.canUpload ? <Upload user={user} upload={upload} /> : <ReadOnly onSignOut={onSignOut} />}
      <ResourceView resource={documents} loading="Fetching your documents…" failedTitle="The library didn't load">
        {(data) => <Documents documents={data.documents} user={user} />}
      </ResourceView>
    </Columns>
  );
}
