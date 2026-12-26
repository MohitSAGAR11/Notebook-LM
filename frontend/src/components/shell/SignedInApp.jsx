import { lazy } from "react";
import { useConversation } from "../../hooks/useConversation.js";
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

function OtherPage({ user, route }) {
  const Page = LAZY_PAGES[route.name];
  return Page ? <Page user={user} /> : <NoPage />;
}

/**
 * Everything one person can see. The parent keys this by session epoch, so a
 * change of person throws away every answer, source, title and open request.
 */
export default function SignedInApp({ account, route, moveKey, landing }) {
  const { session, enterAs, signOut, noteQuestion, notice } = account;
  const { user } = session;
  const conversation = useConversation(noteQuestion);
  const documents = useResource(getDocuments);
  const suggestions = useResource(getSuggestions);

  if (route.name === "landing") return landing;

  const shared = { user, documents, moveKey };
  const page = () => {
    if (route.name === "ask") {
      return <Workspace {...shared} session={session} conversation={conversation} suggestions={suggestions} />;
    }
    if (route.name === "library") return <Library {...shared} onSignOut={signOut} />;
    if (route.name === "document") return <DocumentPage key={route.id} {...shared} id={route.id} passageId={route.passage} />;
    return (
      <Columns aside={<AccessCard user={user} documents={documents} />} moveKey={moveKey}>
        <OtherPage user={user} route={route} />
      </Columns>
    );
  };

  return (
    <AppShell session={session} route={route} onSwitch={enterAs} onSignOut={signOut}>
      {session.notice && (
        <div className="shell-notice">
          <p role="status">{session.notice}</p>
          <button type="button" className="icon-btn" onClick={() => notice(null)} aria-label="Dismiss this message">
            <CloseIcon size={16} />
          </button>
        </div>
      )}
      {page()}
    </AppShell>
  );
}
