import { QuoteIcon } from "../ui/Icons";
import DocArt from "./DocArt";

/** Dashed orange arc that runs off the card's top edge. Pure geometry. */
function TopArc() {
  return (
    <svg className="id-card__arc id-card__arc--top" width="194" height="100" viewBox="0 0 194 100" aria-hidden="true">
      <path d="M2 2c22 58 92 96 150 92 22-2 34-42 40-92" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray="9 7" strokeLinecap="round" />
    </svg>
  );
}

export default function IdCard() {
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
      <p className="id-card__desc">Every answer shows where it comes from, and only uses documents you can open.</p>
    </aside>
  );
}
