import { REPO_URL } from "../landing/content";
import {
  ChartIcon, CompareIcon, GapIcon, GithubIcon, HelpIcon, HomeIcon, LibraryIcon, NotebookIcon, PlugIcon, ReplyIcon,
} from "../ui/Icons";
import PillNav from "../ui/PillNav";
import AccountBar from "./AccountBar";
import PageBoundary from "./PageBoundary";
import SkipLink from "./SkipLink";
import "../pages/shared/pages.css";
import "./shell.css";

/** The pages about a whole company have nothing to show for a guest's few files. */
const PAGES = [
  { label: "Ask", page: "ask", icon: NotebookIcon, isForGuests: true },
  { label: "Library", page: "library", icon: LibraryIcon, isForGuests: true },
  { label: "Conflicts", page: "conflicts", icon: CompareIcon },
  { label: "Actions", page: "actions", icon: ReplyIcon },
  { label: "Quality", page: "quality", icon: ChartIcon },
  { label: "Gaps", page: "gaps", icon: GapIcon },
  { label: "Sources", page: "sources", icon: PlugIcon, isAdminOnly: true },
  { label: "Guide", page: "guide", icon: HelpIcon, isForGuests: true },
];
const HOME = { label: "Front page", href: "#/", icon: HomeIcon };
const REPO = { label: "Source on GitHub", href: REPO_URL, icon: GithubIcon, external: true };

function itemsFor(user, routeName) {
  if (!user) return [HOME, REPO];
  const current = routeName === "document" ? "library" : routeName;
  const pages = PAGES.filter((p) => (user.isGuest ? p.isForGuests : !p.isAdminOnly || user.isAdmin));
  return [HOME, ...pages.map(({ page, label, icon }) => ({ label, icon, href: `#/${page}`, current: page === current }))];
}

/**
 * Everything around an app page: navigation, who you are, and a safety net.
 * Without a session it is only the navigation, for the sign-in screen.
 */
export default function AppShell({ session, route, onSwitch, onSignOut, onEndVisit, onDismissError, children }) {
  const { user } = session;
  return (
    <div className="desk">
      <SkipLink targetId="main">Skip to content</SkipLink>
      <PillNav items={itemsFor(user, route.name)} label="Pages" />
      {user && (
        <AccountBar
          session={session}
          onSwitch={onSwitch}
          onSignOut={onSignOut}
          onEndVisit={onEndVisit}
          onDismissError={onDismissError}
        />
      )}
      <PageBoundary key={`${route.name}/${route.id}`}>{children}</PageBoundary>
    </div>
  );
}
