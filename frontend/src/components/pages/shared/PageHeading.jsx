/** Two-tone page title. The shell moves focus here after navigation, hence tabIndex. */
export default function PageHeading({ top, dim, children }) {
  return (
    <header className="pg-head">
      <h1 className="display display--l" tabIndex={-1}>
        <span>{top}</span> <span className="dim">{dim}</span>
      </h1>
      <p className="lede">{children}</p>
    </header>
  );
}
