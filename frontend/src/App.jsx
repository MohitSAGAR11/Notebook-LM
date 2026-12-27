import LandingPage from "./components/landing/LandingPage";
import AppShell from "./components/shell/AppShell";
import EntryScreen from "./components/shell/EntryScreen";
import SignedInApp from "./components/shell/SignedInApp";
import { useRoute } from "./hooks/useRoute.js";
import { useSession, useSessionStep } from "./hooks/useSession.js";

const APP_HASH = "#/ask";

function openApp(event) {
  event?.preventDefault?.();
  window.location.hash = APP_HASH;
}

function announcementFor({ status, user, epoch }) {
  if (status === "signed-in" && user.isGuest) return "You can add your own file now.";
  if (status === "signed-in" && user.isDemo) return `You are now looking around as ${user.name}, ${user.title}.`;
  return status === "signed-out" && epoch > 0 ? "You are signed out." : "";
}

export default function App() {
  const place = useRoute();
  const account = useSession();
  const { session } = account;
  const { route, moves } = place;
  const step = useSessionStep(account, place);

  const landing = <LandingPage onLaunch={openApp} />;
  // Focus follows a change of page or person, but not the very first screen.
  const moveKey = moves + Math.max(0, session.epoch - 1);

  // "enter" means a link asked for someone else: hide this person right away.
  const isSignedIn = session.status === "signed-in" && step !== "enter";

  let view = landing;
  if (isSignedIn) {
    view = <SignedInApp key={session.epoch} account={account} route={route} moveKey={moveKey} landing={landing} />;
  } else if (step !== "none") {
    view = (
      <AppShell session={{ ...session, user: null }} route={route}>
        <EntryScreen
          session={session}
          step={step}
          moveKey={moveKey}
          onEnter={account.enterAs}
          onGoogle={account.enterWithGoogle}
          onRetry={account.restore}
        />
      </AppShell>
    );
  }

  return (
    <>
      {view}
      <p className="visually-hidden" role="status">
        {announcementFor(session)}
      </p>
    </>
  );
}
