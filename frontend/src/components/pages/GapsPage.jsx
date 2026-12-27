import { getGaps } from "../../lib/pagesApi.js";
import { askedLine, byDemand, gapsSummary, scopeLine } from "./gaps/gapView.js";
import { plural } from "./shared/format.js";
import PageHeading from "./shared/PageHeading.jsx";
import { Empty, ResourceView } from "./shared/States.jsx";
import Tag from "./shared/Tag.jsx";
import { useResource } from "./shared/useResource.js";
import "./shared/pages.css";

function Gap({ gap, isFirst }) {
  return (
    <li className="row pg-gap">
      <p className="pg-gap__count" aria-hidden="true">
        ×{gap.count}
      </p>
      <div className="pg-gap__text">
        <h2 className="pg-gap__question">{gap.question}</h2>
        <p className="row__meta">
          <span>
            Asked {plural(gap.count, "time")}. {askedLine(gap)}
          </span>
        </p>
        {isFirst && <Tag tone="orange">Write this one first</Tag>}
      </div>
    </li>
  );
}

export default function GapsPage({ user }) {
  const resource = useResource(getGaps);
  return (
    <div className="pg">
      <PageHeading top="What to" dim="write next">
        Questions that got no answer. Repeats are grouped, and the most asked come first, so you know which
        document is missing.
      </PageHeading>
      <ResourceView resource={resource} loading="Grouping unanswered questions…" failedTitle="The list didn't load">
        {({ gaps, isSample }) => (
          <>
            <p className="pg-banner">
              {isSample && <strong>Sample data. </strong>}
              {scopeLine({ isSample, isAdmin: Boolean(user?.isAdmin) })}
            </p>
            {gaps.length === 0 ? (
              <Empty title="No gaps so far">
                Every question asked so far found an answer, or nobody has asked anything yet.
              </Empty>
            ) : (
              <>
                <p className="pg-count">{gapsSummary(gaps)}</p>
                <ol className="pg-list">
                  {byDemand(gaps).map((gap, i) => (
                    <Gap key={gap.question} gap={gap} isFirst={i === 0 && gaps.length > 1} />
                  ))}
                </ol>
                <p className="pg-note">
                  A question can also land here because the person asking couldn&apos;t open the document that
                  answers it.
                </p>
              </>
            )}
          </>
        )}
      </ResourceView>
    </div>
  );
}
