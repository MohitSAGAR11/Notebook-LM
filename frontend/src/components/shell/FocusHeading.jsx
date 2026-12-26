import { useEffect } from "react";

/**
 * Moves focus to the page heading after a move between pages or people, so
 * keyboard and screen reader users start at the top of the new page. Render it
 * inside the page's Suspense boundary: it then runs once the page is there.
 * @param {{ moveKey: number }} props 0 on first load, when focus is left alone
 */
export default function FocusHeading({ moveKey }) {
  useEffect(() => {
    if (moveKey === 0) return;
    const heading = document.querySelector("#main h1") ?? document.getElementById("main");
    if (!heading) return;
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  }, [moveKey]);
  return null;
}
