/** Moves focus without touching the address: pages live in the hash. */
export default function SkipLink({ targetId, children }) {
  const jump = (e) => {
    e.preventDefault();
    const target = document.getElementById(targetId);
    target?.focus();
    target?.scrollIntoView({ block: "nearest" });
  };
  return (
    <a className="skip-link" href={`#${targetId}`} onClick={jump}>
      {children}
    </a>
  );
}
