import { ChartIcon, GithubIcon, LayersIcon, NotebookIcon, QuoteIcon } from "../ui/Icons";
import { APP_HREF, REPO_URL } from "./content";

/** Dashed orange arc that runs off the card's top edge. Pure geometry. */
function TopArc() {
  return (
    <svg className="id-card__arc id-card__arc--top" width="194" height="100" viewBox="0 0 194 100" aria-hidden="true">
      <path d="M2 2c22 58 92 96 150 92 22-2 34-42 40-92" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray="9 7" strokeLinecap="round" />
    </svg>
  );
}

const Lock = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
  </svg>
);

/** The product's own picture: an open page that answers, and a locked one that stays out of it. */
function DocArt() {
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

export default function IdCard({ onLaunch }) {
  return (
    <aside className="id-card id-card--hero" aria-label="About Notebook-LLM">
      <TopArc />
      <DocArt />
      <h2 className="id-card__name">Notebook-LLM</h2>
      <span className="id-card__badge" aria-hidden="true">
        {/* Anchored to the badge so the arc always leaves from it, whatever the card height. */}
        <svg className="id-card__arc id-card__arc--side" width="270" height="64" viewBox="0 0 270 64" aria-hidden="true">
          <path d="M268 2c-10 30-40 48-96 54-50 6-110 6-170 6" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray="9 7" strokeLinecap="round" />
        </svg>
        <QuoteIcon size={18} />
      </span>
      <p className="id-card__desc">Ask your company anything. You only hear from documents you can open.</p>
      <div className="id-card__icons">
        <a href={APP_HREF} onClick={onLaunch} aria-label="Open the app" title="Open the app">
          <NotebookIcon size={22} />
        </a>
        <a href="#/quality?as=intern" aria-label="Quality results" title="Quality results">
          <ChartIcon size={22} />
        </a>
        <a href="#pipeline" aria-label="How it works" title="How it works">
          <LayersIcon size={22} />
        </a>
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer" aria-label="Source code on GitHub (new tab)" title="Source on GitHub">
          <GithubIcon size={22} />
        </a>
      </div>
    </aside>
  );
}
