import { useRef, useState } from "react";
import { getSources } from "../../lib/pagesApi.js";
import PageHeading from "./shared/PageHeading.jsx";
import ActionButton from "./shared/ActionButton.jsx";
import { Empty, ResourceView } from "./shared/States.jsx";
import { useRefocus } from "./shared/useRefocus.js";
import { useResource } from "./shared/useResource.js";
import ConnectSources from "./sources/ConnectSources.jsx";
import { changesLine } from "./sources/sourceForms.js";
import SourceItem from "./sources/SourceItem.jsx";
import "./shared/pages.css";

function NotAdmin({ user }) {
  return (
    <Empty title="Only an admin can manage sources">
      {user?.isDemo
        ? "Demo visitors are read-only. The demo company comes with its own files and simulated Slack channels, so there is nothing to connect. Run your own copy to connect Google Drive and Slack."
        : "An admin decides which Google Drive folders and Slack workspaces are searched. Ask them if something you need is missing. You still only get answers from documents you can open."}
    </Empty>
  );
}

function AdminSources({ onSourcesChanged }) {
  const resource = useResource(getSources);
  const [notice, setNotice] = useState("");
  const listRef = useRef(null);
  const { data, update, reload, status } = resource;
  useRefocus(listRef, data?.sources.length ?? null);

  const change = (apply) => update((d) => ({ ...d, sources: apply(d.sources) }));
  const connected = ({ source, serviceAccountEmail }) => {
    change((all) => [...all.filter((s) => s.id !== source.id), source]);
    const email = serviceAccountEmail ?? source.serviceAccountEmail;
    onSourcesChanged();
    setNotice(`“${source.name}” is connected.${email ? ` Make sure the folder is shared with ${email} as an Editor, then sync it.` : " Sync it to bring in its documents."}`);
  };
  const synced = (source) => {
    change((all) => all.map((s) => (s.id === source.id ? source : s)));
    onSourcesChanged(); // a sync that failed halfway may still have added or hidden documents
    if (source.status === "error") {
      setNotice(`“${source.name}” couldn't be synced.`);
      return;
    }
    setNotice(`“${source.name}” is synced${source.lastError ? ", with problems" : ""}. ${changesLine(source.stats) ?? ""}`);
  };
  const deleted = ({ id, name }) => {
    change((all) => all.filter((s) => s.id !== id));
    onSourcesChanged();
    setNotice(`“${name}” was removed.`);
  };

  return (
    <>
      <p className={notice ? "pg-banner" : "visually-hidden"} role="status">
        {notice}
      </p>
      <ResourceView resource={resource} loading="Checking your sources…" failedTitle="The sources didn't load">
        {({ sources, serviceAccountEmail }) => (
          <>
            <section className="pg-section" aria-labelledby="sources-title">
              <div className="pg-conflict__head">
                <h2 id="sources-title" className="pg-h2" tabIndex={-1} ref={listRef}>
                  What is searched
                </h2>
                <ActionButton isSmall isUnavailable={status === "loading"} onClick={reload}>
                  {status === "loading" ? "Refreshing…" : "Refresh"}
                </ActionButton>
              </div>
              {sources.length === 0 ? (
                <Empty title="Nothing connected yet">Connect a Drive folder or a Slack workspace below.</Empty>
              ) : (
                <ul className="pg-list">
                  {sources.map((s) => (
                    <SourceItem key={s.id} source={s} onSynced={synced} onDeleted={deleted} />
                  ))}
                </ul>
              )}
            </section>
            <ConnectSources knownEmail={serviceAccountEmail ?? null} onConnected={connected} />
          </>
        )}
      </ResourceView>
    </>
  );
}

/** @param {{ user: object, onSourcesChanged: () => void }} props called when what people can open may have changed */
export default function SourcesPage({ user, onSourcesChanged }) {
  return (
    <div className="pg">
      <PageHeading top="Connected" dim="sources">
        The folders and channels answers come from. Each one keeps its own permissions, and they are checked again
        on every sync.
      </PageHeading>
      {user?.isAdmin ? <AdminSources onSourcesChanged={onSourcesChanged} /> : <NotAdmin user={user} />}
    </div>
  );
}
