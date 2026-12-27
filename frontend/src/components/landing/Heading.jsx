import Reveal from "../ui/Reveal";

/** Two-tone display heading. The space keeps the two halves apart when read aloud. */
export default function Heading({ top, dim, size = "l", id, as = "h2" }) {
  return (
    <Reveal as={as} id={id} className={`display display--${size}`}>
      <span>{top}</span> <span className="dim">{dim}</span>
    </Reveal>
  );
}
