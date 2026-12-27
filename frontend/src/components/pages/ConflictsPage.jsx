import { useState } from "react";
import { getConflicts } from "../../lib/pagesApi.js";
import ConflictItem from "./conflicts/ConflictItem.jsx";
import { countLine, decisionOf } from "./conflicts/conflictView.js";
import PageHeading from "./shared/PageHeading.jsx";
import { Empty, ResourceView } from "./shared/States.jsx";
import { useResource } from "./shared/useResource.js";
import "./shared/pages.css";

export default function ConflictsPage({ user }) {
  const resource = useResource(getConflicts);
  const [announcement, setAnnouncement] = useState("");

  const replace = (next) => {
    resource.update((data) => ({
      ...data,
      conflicts: data.conflicts.map((c) => (c.id === next.id ? next : c)),
    }));
    setAnnouncement(`${next.topic || "Contradiction"}: ${decisionOf(next)?.label ?? "Reopened"}.`);
  };

  return (
    <div className="pg">
      <PageHeading top="Documents" dim="disagree">
        Two documents that answer the same question differently, side by side. You only see a conflict
        when you can open both documents. The scan can raise false alarms, so read both before you act.
      </PageHeading>
      <p className="visually-hidden" role="status">
        {announcement}
      </p>
      <ResourceView
        resource={resource}
        loading="Looking for documents that disagree…"
        failedTitle="The conflicts didn't load"
      >
        {({ conflicts }) =>
          conflicts.length === 0 ? (
            <Empty title="None recorded yet">
              A nightly scan looks for documents that contradict each other. What it finds between documents you can
              open is listed here.
            </Empty>
          ) : (
            <>
              <p className="pg-count">{countLine(conflicts)}</p>
              <ul className="pg-list">
                {conflicts.map((c) => (
                  <ConflictItem key={c.id} conflict={c} canDecide={Boolean(user?.isAdmin)} onChange={replace} />
                ))}
              </ul>
            </>
          )
        }
      </ResourceView>
    </div>
  );
}
