import { documentHref } from "../../shell/routes.js";
import { formatDate } from "../shared/format.js";

/** The passages the draft relies on, numbered like the [1] markers in it. */
export default function Citations({ citations }) {
  if (citations.length === 0) {
    return <p className="pg-note">This draft cites no documents. Check every claim yourself.</p>;
  }
  return (
    <ul className="pg-cites">
      {citations.map((c) => {
        const date = formatDate(c.updatedAt);
        return (
          <li key={c.n ?? c.chunkId}>
            <details className="pg-cite">
              <summary>
                <span className="chip__n">{c.n}</span>
                <span>
                  {c.title}
                  {c.heading && <span className="pg-cite__heading">{c.heading}</span>}
                </span>
              </summary>
              <div className="pg-cite__body">
                <p className="pg-cite__text">{c.text}</p>
                <p className="pg-note">
                  {date && `Updated ${date}. `}
                  <a className="pg-link" href={documentHref(c.documentId, c.chunkId)}>
                    Open the document<span className="visually-hidden">: {c.title}</span>
                  </a>
                </p>
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
