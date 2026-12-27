import Reveal from "../ui/Reveal";

const STAGGER_MS = 70;

/** Numbered instructions. The list itself gives screen readers the numbers. */
export default function Steps({ steps }) {
  return (
    <ol className="list">
      {steps.map(({ title, body }, i) => (
        <Reveal as="li" key={title} delay={i * STAGGER_MS}>
          <div className="row row--hover">
            <h3 className="row__title">
              <span className="row__step" aria-hidden="true">
                {String(i + 1).padStart(2, "0")}
              </span>
              {title}
            </h3>
            <p className="row__body">{body}</p>
          </div>
        </Reveal>
      ))}
    </ol>
  );
}
