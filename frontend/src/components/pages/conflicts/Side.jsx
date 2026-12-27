import { documentHref } from "../../shell/routes.js";
import { formatDate } from "../shared/format.js";
import { ageOf, splitAtClaim } from "./conflictView.js";

function Passage({ text, claim }) {
  const parts = splitAtClaim(text, claim);
  if (!parts) {
    return (
      <>
        {claim && <p className="pg-sheet__claim">{claim}</p>}
        <p className="pg-sheet__text">{text}</p>
      </>
    );
  }
  return (
    <p className="pg-sheet__text">
      {parts.before}
      <mark>{parts.claim}</mark>
      {parts.after}
    </p>
  );
}

/** One of the two documents, shown as a page with the disagreeing words marked. */
export default function Side({ conflict, side }) {
  const { documentId, title, updatedAt, claim, text } = conflict[side];
  const age = ageOf(conflict, side);
  const date = formatDate(updatedAt);

  return (
    <article className="pg-sheet">
      <header className="pg-sheet__head">
        <h3 className="pg-sheet__title">
          <a href={documentHref(documentId)}>{title}</a>
        </h3>
        <p className="pg-sheet__facts">
          {date ? <time dateTime={updatedAt}>Updated {date}</time> : <span>No date</span>}
          {age && <span className={`pg-age pg-age--${age}`}>{age === "newer" ? "Newer" : "Older"}</span>}
        </p>
      </header>
      <Passage text={text ?? ""} claim={claim} />
    </article>
  );
}
