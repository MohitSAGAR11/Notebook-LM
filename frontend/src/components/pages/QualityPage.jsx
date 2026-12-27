import { getQuality } from "../../lib/pagesApi.js";
import Comparison from "./quality/Comparison.jsx";
import ConflictScan from "./quality/ConflictScan.jsx";
import Leak from "./quality/Leak.jsx";
import { allRuns, metricRows } from "./quality/metrics.js";
import RunFacts from "./quality/RunFacts.jsx";
import PageHeading from "./shared/PageHeading.jsx";
import { Empty, ResourceView } from "./shared/States.jsx";
import { useResource } from "./shared/useResource.js";
import "./shared/pages.css";

function Runs({ runs }) {
  return (
    <section className="pg-section" aria-labelledby="runs-title">
      <h2 id="runs-title" className="pg-h2">
        What was measured
      </h2>
      {runs.length === 0 ? (
        <Empty title="No runs yet">
          The evaluation hasn&apos;t saved a result to this database. Numbers appear here after it runs.
        </Empty>
      ) : (
        <ul className="pg-list pg-list--runs">
          {runs.map((run) => (
            <li key={`${run.version}-${run.kind}-${run.createdAt}`}>
              <RunFacts run={run} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function QualityPage() {
  const resource = useResource(getQuality);
  return (
    <div className="pg">
      <PageHeading top="Answer" dim="quality">
        How well it finds and answers, measured on a fixed set of questions about the demo company.
      </PageHeading>
      <ResourceView resource={resource} loading="Loading the latest results…" failedTitle="The results didn't load">
        {(data) => (
          <>
            <Leak run={data.leak} />
            <Comparison rows={metricRows(data.versions ?? [])} />
            <ConflictScan run={data.conflicts} />
            <Runs runs={allRuns(data)} />
          </>
        )}
      </ResourceView>
    </div>
  );
}
