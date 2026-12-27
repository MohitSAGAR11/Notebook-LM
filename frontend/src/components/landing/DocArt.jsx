const Lock = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
  </svg>
);

/** The product's own picture: an open page that answers, and a locked one that stays out of it. */
export default function DocArt() {
  return (
    <div className="doc-art" aria-hidden="true">
      <div className="doc-art__locked">
        <Lock />
      </div>
      <div className="doc-art__page">
        <span className="doc-art__line" style={{ width: "62%" }} />
        <span className="doc-art__line" />
        <span className="doc-art__line" style={{ width: "88%" }} />
        <span className="doc-art__line doc-art__line--hit" />
        <span className="doc-art__line doc-art__line--hit" style={{ width: "70%" }} />
        <span className="doc-art__line" style={{ width: "92%" }} />
        <span className="doc-art__line" style={{ width: "54%" }} />
      </div>
      <div className="doc-art__ask">When is the pay review?</div>
      <div className="doc-art__source">
        <span className="chip__n">1</span>
        <span>
          Staff handbook<em>You can open this</em>
        </span>
      </div>
    </div>
  );
}
