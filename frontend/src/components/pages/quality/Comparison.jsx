import { VERSIONS } from "./metrics.js";

function Cell({ cell }) {
  return (
    <div className="pg-metric__cell">
      <dt>
        {cell.name}
        {cell.note && `, ${cell.note}`}
        {cell.isLive && <> <span className="pg-metric__live">Live site</span></>}
      </dt>
      <dd>
        {/* The number is the content; the bar only draws it. An empty bar would read as zero. */}
        {cell.isMeasured && (
          <span className="pg-bar" aria-hidden="true">
            <span className={`pg-bar__fill pg-bar__fill--${cell.version}`} style={{ inlineSize: `${cell.share * 100}%` }} />
          </span>
        )}
        <span className={cell.isMeasured ? "pg-metric__value" : "pg-metric__missing"}>{cell.text}</span>
      </dd>
    </div>
  );
}

/** Version 1 against version 2, one metric per row. */
export default function Comparison({ rows }) {
  return (
    <section className="pg-section" aria-labelledby="compare-title">
      <h2 id="compare-title" className="pg-h2">
        Version 1 against version 2
      </h2>
      <p className="pg-note">
        The live site is <strong>version 2 on the free server</strong>. That server is too small to run the reranker,
        the model that sorts the passages once more, so it goes without and gives the language model more passages
        instead. Version 2 is the full design on a normal computer.
      </p>
      <ul className="pg-legend" aria-hidden="true">
        {VERSIONS.map((v) => (
          <li key={v.key}>
            <span className={`pg-legend__key pg-bar__fill--${v.key}`} />
            {v.name}
          </li>
        ))}
      </ul>
      <ul className="pg-list">
        {rows.map((row) => (
          <li key={row.key} className="pg-metric">
            <div>
              <h3 className="pg-metric__title">{row.title}</h3>
              <p className="pg-note">{row.explain}</p>
            </div>
            <dl className="pg-metric__cells">
              {row.cells.map((cell) => (
                <Cell key={cell.version} cell={cell} />
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}
