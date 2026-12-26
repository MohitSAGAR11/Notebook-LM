import Reveal from "../ui/Reveal";
import { ArrowUpRight } from "../ui/Icons";

/** A list row that is one big link. */
export default function Row({ href, onClick, isExternal, icon: Icon, step, title, body, meta, delay }) {
  return (
    <Reveal as="li" delay={delay}>
      <a
        className={`row${Icon ? " row--icon" : ""}`}
        href={href}
        onClick={onClick}
        {...(isExternal ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      >
        {Icon && (
          <span className="row__icon">
            <Icon size={24} />
          </span>
        )}
        <span className="row__stack">
          <span className="row__title">
            {step && <span className="row__step">{step}</span>}
            {title}
          </span>
          <span className="row__body">{body}</span>
          {meta && (
            <span className="row__meta">
              <span>{meta[0]}</span>
              <span>{meta[1]}</span>
            </span>
          )}
        </span>
        <span className="row__arrow" aria-hidden="true">
          <ArrowUpRight size={18} />
        </span>
        {isExternal && <span className="visually-hidden">(opens the file on GitHub in a new tab)</span>}
      </a>
    </Reveal>
  );
}
