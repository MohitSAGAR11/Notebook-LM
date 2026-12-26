/** A short status word. The tone only supports the word, never replaces it. */
export default function Tag({ tone = "plain", children }) {
  return <span className={`pg-tag pg-tag--${tone}`}>{children}</span>;
}
