import { leakView } from "./metrics.js";
import RunFacts from "./RunFacts.jsx";

/** The number the whole product rests on, so it gets the most space. */
export default function Leak({ run }) {
  const { state, value, text } = leakView(run);
  return (
    <section className={`pg-leak pg-leak--${state}`} aria-labelledby="leak-title">
      <h2 id="leak-title" className="pg-leak__title">
        Leak rate
      </h2>
      <p className="pg-leak__value">{value}</p>
      <p className="pg-leak__text">{text}</p>
      <p className="pg-note">
        Every demo person asks every test question and tries to open every document. If a passage, title,
        citation or conflict notice slips through, it counts as a leak and the build fails.
      </p>
      {run && <RunFacts run={run} />}
    </section>
  );
}
