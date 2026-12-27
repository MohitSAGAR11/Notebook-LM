import { formatDate } from "../shared/format.js";
import { commitOf, sizeOf } from "./metrics.js";

/** What was measured, word for word as the server sent it, and when. */
export default function RunFacts({ run }) {
  const date = formatDate(run.createdAt);
  const commit = commitOf(run);
  return (
    <div className="pg-run">
      <p className="pg-run__label">{run.label}</p>
      <p className="pg-run__facts">
        {date ? <time dateTime={run.createdAt}>{date}</time> : "Date not recorded"}
        {" · "}
        {sizeOf(run)}
        {commit && ` · ${commit}`}
      </p>
    </div>
  );
}
