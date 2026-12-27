import { pagesFor, stepsFor, tipsFor } from "../guide/guideContent.js";
import Steps from "../guide/Steps.jsx";
import Row from "../landing/Row.jsx";
import { ChartIcon, CompareIcon, GapIcon, LibraryIcon, NotebookIcon, PlugIcon, ReplyIcon } from "../ui/Icons";
import PageHeading from "./shared/PageHeading.jsx";
import "./shared/pages.css";

const ICONS = {
  ask: NotebookIcon,
  library: LibraryIcon,
  conflicts: CompareIcon,
  actions: ReplyIcon,
  quality: ChartIcon,
  gaps: GapIcon,
  sources: PlugIcon,
};

function Section({ id, title, children }) {
  return (
    <section className="pg-section" aria-labelledby={id}>
      <h2 id={id} className="pg-h2">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function GuidePage({ user }) {
  return (
    <div className="pg pg-guide">
      <PageHeading top="How to" dim="use this">
        Ask a question and get an answer from the documents you can open, with its sources.
      </PageHeading>
      <Section id="guide-steps" title="Step by step">
        <Steps steps={stepsFor(user)} />
      </Section>
      <Section id="guide-pages" title="What each page is for">
        <ul className="list">
          {pagesFor(user).map(({ icon, ...page }) => (
            <Row key={page.href} {...page} icon={ICONS[icon]} />
          ))}
        </ul>
      </Section>
      <Section id="guide-tips" title="If something looks wrong">
        <ul className="list">
          {tipsFor(user).map((tip) => (
            <li key={tip.title} className="row">
              <h3 className="row__title">{tip.title}</h3>
              <p className="row__body">{tip.body}</p>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
