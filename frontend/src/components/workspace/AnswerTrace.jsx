import { plural } from "../pages/shared/format.js";
import { formatMs } from "../pages/quality/metrics.js";

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
/** Small servers go without the reranker, and then its step and scores mean nothing. */
const isReranked = ({ candidates = [] }) => candidates.some((c) => isNumber(c.rerankScore));

const STEPS = [
  { key: "rewriteMs", label: "Rewrite the question", happened: (trace) => trace.rewritten },
  { key: "embedMs", label: "Read the question" },
  { key: "searchMs", label: "Search by meaning and by words" },
  { key: "rerankMs", label: "Re-rank the best passages", happened: isReranked },
  { key: "generateMs", label: "Write the answer", happened: (trace) => trace.llmCalls },
  { key: "totalMs", label: "In total" },
];

const rank = (value) => value ?? "none";
const score = (value, digits) => (isNumber(value) ? value.toFixed(digits) : "none");

function summaryLine({ isPrepared, llmCalls, timings }) {
  const made = llmCalls ? plural(llmCalls, "model call") : "no model call";
  const calls = isPrepared ? "written earlier" : made;
  return isNumber(timings?.totalMs) ? `${calls}, ${formatMs(timings.totalMs)}` : calls;
}

function Candidates({ candidates, usedLabel }) {
  const hasRerankScores = isReranked({ candidates });
  return (
    <div className="scroller" tabIndex={0} role="region" aria-label="Passages that were considered">
      <table className="trace__table">
        <thead>
          <tr>
            <th scope="col">Passage</th>
            <th scope="col">Meaning rank</th>
            <th scope="col">Word rank</th>
            <th scope="col">Merged score</th>
            {hasRerankScores && <th scope="col">Reranker score</th>}
            <th scope="col">{usedLabel}</th>
          </tr>
        </thead>
        <tbody>
          {candidates.map((c) => (
            <tr key={c.chunkId} className={c.isUsed ? "is-used" : undefined}>
              <th scope="row">
                {c.title}
                {c.heading && <span className="trace__heading">{c.heading}</span>}
              </th>
              <td>{rank(c.vectorRank)}</td>
              <td>{rank(c.textRank)}</td>
              <td>{score(c.rrfScore, 4)}</td>
              {hasRerankScores && <td>{score(c.rerankScore, 2)}</td>}
              <td>{c.isUsed ? "Yes" : "No"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * How the answer came about: calls, timings and every passage that was weighed.
 * `isUsed` means a passage was sent to the model, which is more than it cited.
 */
export default function AnswerTrace({ trace, usedLabel = "Sent to the model" }) {
  const { rewritten, isPrepared, model, timings = {}, candidates = [] } = trace;
  const steps = STEPS.filter(({ key, happened }) => isNumber(timings[key]) && (!happened || happened(trace)));
  return (
    <details className="trace">
      <summary>
        How this was answered <span className="trace__short">{summaryLine(trace)}</span>
      </summary>
      <div className="trace__body">
        {rewritten && (
          <p>
            Your question was read as: <strong>{rewritten}</strong>
          </p>
        )}
        {isPrepared && <p>This answer was written earlier for people with exactly your access, to save model calls.</p>}
        {model && <p>Written by {model}.</p>}
        <dl className="trace__steps">
          {steps.map(({ key, label }) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>{formatMs(timings[key])}</dd>
            </div>
          ))}
        </dl>
        {candidates.length > 0 && <Candidates candidates={candidates} usedLabel={usedLabel} />}
      </div>
    </details>
  );
}
