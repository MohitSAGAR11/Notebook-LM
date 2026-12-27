import { Suspense } from "react";
import { Loading } from "../pages/shared/States.jsx";
import FocusHeading from "./FocusHeading";
import PageBoundary from "./PageBoundary";

/**
 * White card on the left, reading column on the right. The card stays put
 * while the column loads or if it breaks.
 */
export default function Columns({ aside, moveKey, className = "", children }) {
  return (
    <div className="frame app-frame">
      <div className="frame__left">{aside}</div>
      <main id="main" tabIndex={-1} className={`frame__right${className ? ` ${className}` : ""}`}>
        <PageBoundary>
          <Suspense fallback={<Loading>Opening the page…</Loading>}>
            {children}
            <FocusHeading moveKey={moveKey} />
          </Suspense>
        </PageBoundary>
      </main>
    </div>
  );
}
