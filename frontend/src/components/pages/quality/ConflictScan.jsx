import { CONFLICT_METRICS, formatShare, NOT_MEASURED } from "./metrics.js";

export default function ConflictScan({ run }) {
  return (
    <section className="pg-section" aria-labelledby="scan-title">
      <h2 id="scan-title" className="pg-h2">
        Contradiction scan
      </h2>
      <dl className="pg-figures">
        {CONFLICT_METRICS.map(({ key, title, explain }) => {
          const text = formatShare(run?.metrics?.[key]);
          return (
            <div key={key} className="pg-figure">
              <dt className="pg-figure__title">{title}</dt>
              <dd className={text === NOT_MEASURED ? "pg-metric__missing" : "pg-figure__value"}>{text}</dd>
              <dd className="pg-note">{explain}</dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
