/** A numbered source under an answer. Opens the passage it points to. */
export default function SourceChip({ number, label, onOpen, isActive = false }) {
  return (
    <button type="button" className="chip" onClick={onOpen} aria-pressed={isActive}>
      <span className="visually-hidden">Open source </span>
      <span className="chip__n">{number}</span>
      <span className="chip__label">{label}</span>
    </button>
  );
}
