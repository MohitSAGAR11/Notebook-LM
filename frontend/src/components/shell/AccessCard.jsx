import { formatDate, formatDateTime, plural } from "../pages/shared/format.js";
import { LibraryIcon } from "../ui/Icons";
import { byNewest } from "../workspace/documentList.js";
import { documentHref } from "./routes.js";

const RECENT = 3;

function Recent({ documents }) {
  const recent = byNewest(documents).slice(0, RECENT);
  if (recent.length === 0) return <p className="access__note">There is nothing here for you yet.</p>;
  return (
    <ul className="access__recent">
      {recent.map((d) => (
        <li key={d.id}>
          <a href={documentHref(d.id)}>
            <span className="access__doc">{d.title}</span>
            <span className="access__date">{formatDate(d.updatedAt) ?? "No date"}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Holds the space of the list while it loads, so the card doesn't jump. */
function RecentPlaceholder() {
  return (
    <ul className="access__recent" aria-hidden="true">
      {Array.from({ length: RECENT }, (_, i) => (
        <li key={i} className="access__blank" />
      ))}
    </ul>
  );
}

function countLine({ status, data }) {
  if (data) return `${plural(data.documents.length, "document")} you can open`;
  return status === "failed" ? "Your documents didn't load" : "Counting your documents…";
}

function titleOf(user) {
  if (user.isGuest) return `Files deleted on ${formatDateTime(user.guestExpiresAt)}`;
  return user.title || (user.isAdmin ? "Admin" : user.email);
}

/** The white card: who you are, what you can see, and whatever the page adds. */
export default function AccessCard({ user, documents, isInLibrary = false, children }) {
  const { status, data, reload } = documents;
  return (
    <aside className="id-card access" aria-label="Who you are and what you can see">
      <div className="access__tile">
        <LibraryIcon size={30} />
        <span className="access__count">{countLine(documents)}</span>
      </div>
      <div className="access__who">
        <p className="id-card__name">{user.name || user.email}</p>
        <p className="access__title">{titleOf(user)}</p>
      </div>
      <div className={`access__docs${isInLibrary ? " is-list-only" : ""}`}>
        {data && <Recent documents={data.documents} />}
        {status === "loading" && !data && <RecentPlaceholder />}
        {status === "failed" && !data && (
          <button type="button" className="access__link" onClick={reload}>
            Try again
          </button>
        )}
        {!isInLibrary && (
          <a className="access__link" href="#/library">
            Open the library
          </a>
        )}
      </div>
      {children}
    </aside>
  );
}
