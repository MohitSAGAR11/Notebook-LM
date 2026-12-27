import { formatDate } from "../pages/shared/format.js";
import Tag from "../pages/shared/Tag.jsx";
import { documentHref } from "../shell/routes.js";
import { CompareIcon } from "../ui/Icons";

function newerLine({ newer, a, b }) {
  if (newer !== "a" && newer !== "b") return "We can't tell which one is newer.";
  return `“${(newer === "a" ? a : b).title}” is newer. Newer isn't always right, so check before you rely on it.`;
}

function Side({ side, isNewer }) {
  const date = formatDate(side.updatedAt);
  return (
    <li className="conflict__side">
      <p className="conflict__doc">
        <a href={documentHref(side.documentId)}>{side.title}</a>
      </p>
      <p className="conflict__date">
        {date ? `Updated ${date}` : "No date"} {isNewer && <Tag tone="lime">Newer</Tag>}
      </p>
      <p className="conflict__claim">{side.claim || side.text}</p>
      {side.claim && side.text && side.text !== side.claim && (
        <details className="conflict__more">
          <summary>
            Read the passage<span className="visually-hidden"> from {side.title}</span>
          </summary>
          <p>{side.text}</p>
        </details>
      )}
    </li>
  );
}

/** Shown under an answer when two of its documents say different things. */
export default function ConflictNotice({ conflict }) {
  const isConfirmed = conflict.stage === "confirmed" || conflict.isSample;
  return (
    <section className="conflict" aria-label={`Documents disagree: ${conflict.topic || "this answer"}`}>
      <div className="conflict__head">
        <CompareIcon size={20} />
        <h3>{isConfirmed ? "These documents disagree" : "These documents may disagree"}</h3>
      </div>
      <p className="conflict__summary">{conflict.summary}</p>
      <ul className="conflict__pair">
        <Side side={conflict.a} isNewer={conflict.newer === "a"} />
        <Side side={conflict.b} isNewer={conflict.newer === "b"} />
      </ul>
      <p className="conflict__note">{newerLine(conflict)}</p>
    </section>
  );
}
