import { lazy, useCallback, useState } from "react";
import { canStop, uploadNotice } from "../../hooks/upload.js";
import { useConversation } from "../../hooks/useConversation.js";
import { useUnloadWarning } from "../../hooks/useUnloadWarning.js";
import { useUpload } from "../../hooks/useUpload.js";
import { getDocuments, getSuggestions } from "../../lib/api.js";
import { Empty } from "../pages/shared/States.jsx";
import PageHeading from "../pages/shared/PageHeading.jsx";
import { useResource } from "../pages/shared/useResource.js";
import { CloseIcon } from "../ui/Icons";
import DocumentPage from "../workspace/DocumentPage";
import Library from "../workspace/Library";
import Workspace from "../workspace/Workspace";
import AccessCard from "./AccessCard";
import AppShell from "./AppShell";
import Columns from "./Columns";

const LAZY_PAGES = {
  conflicts: lazy(() => import("../pages/ConflictsPage.jsx")),
  actions: lazy(() => import("../pages/ActionsPage.jsx")),
  quality: lazy(() => import("../pages/QualityPage.jsx")),
  gaps: lazy(() => import("../pages/GapsPage.jsx")),
  sources: lazy(() => import("../pages/SourcesPage.jsx")),
  guide: lazy(() => import("../pages/GuidePage.jsx")),
};

function NoPage() {
  return (
    <div className="pg">
      <PageHeading top="Not" dim="here">
        There is no page at this address.
      </PageHeading>
      <Empty title="Where to go instead">
        <a className="pg-link" href="#/ask">
          Ask a question
        </a>{" "}
        or{" "}
        <a className="pg-link" href="#/library">
          open the library
        </a>
        .
      </Empty>
    </div>
  );
}

function OtherPage({ route, ...props }) {
  const Page = LAZY_PAGES[route.name];
  return Page ? <Page {...props} /> : <NoPage />;
}

function Notice({ text, onDismiss }) {
  return (
    <div className="shell-notice">
      <p role="status">{text}</p>
      <button type="button" className="icon-btn" onClick={onDismiss} aria-label="Dismiss this message">
        <CloseIcon size={16} />
      </button>
    </div>
  );
}

/**
 * Everything one person can see. The parent keys this by session epoch, so a
 * change of person throws away every answer, source, title and open request.
 */
export default function SignedInApp({ account, route, moveKey, landing }) {
  const { session, enterAs, signOut, deleteMe, noteQuestion, notice } = account;
  const { user } = session;
  const documents = useResource(getDocuments);
  const suggestions = useResource(getSuggestions);
  const upload = useUpload(documents.reload);
  const { dismiss: putUploadAway } = upload;
  const onAsked = useCallback(
    (question) => {
      noteQuestion(question);
      putUploadAway(); // they have read how it ended, on the page this question replaces
    },
    [noteQuestion, putUploadAway],
  );
  const conversation = useConversation(onAsked);
  const [draftEdits, setDraftEdits] = useState({}); // reply text typed but not saved
  useUnloadWarning(Object.keys(draftEdits).length > 0 || canStop(upload.phase));

  if (route.name === "landing") return landing;

  const shared = { user, documents, moveKey };
  const showsUpload = route.name === "library" || (route.name === "ask" && conversation.turns.length === 0);
  const uploadEnd = showsUpload ? null : uploadNotice(upload.phase, upload.drive); // those pages show it themselves
  const page = () => {
    if (route.name === "ask") {
      return (
        <Workspace {...shared} session={session} conversation={conversation} suggestions={suggestions} upload={upload} />
      );
    }
    if (route.name === "library") return <Library {...shared} upload={upload} onSignOut={signOut} />;
    if (route.name === "document") return <DocumentPage key={route.id} {...shared} id={route.id} passageId={route.passage} onDeleted={putUploadAway} />;
    return (
      <Columns aside={<AccessCard user={user} documents={documents} />} moveKey={moveKey}>
        <OtherPage
          route={route}
          user={user}
          onSourcesChanged={documents.reload}
          draftEdits={draftEdits}
          onDraftEdits={setDraftEdits}
        />
      </Columns>
    );
  };

  return (
    <AppShell
      session={session}
      route={route}
      onSwitch={enterAs}
      onSignOut={signOut}
      onDeleteMe={deleteMe}
      onDismissError={() => notice(null)}
    >
      {session.notice && <Notice text={session.notice} onDismiss={() => notice(null)} />}
      {!session.notice && uploadEnd && <Notice text={uploadEnd} onDismiss={upload.dismiss} />}
      {page()}
    </AppShell>
  );
}
