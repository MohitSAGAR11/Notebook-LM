import { useCallback, useEffect, useState } from "react";
import { parseRoute, titleFor, withoutPersona } from "../components/shell/routes.js";

const readRoute = () => parseRoute(window.location.hash);
const isSamePage = (a, b) => a.name === b.name && a.id === b.id;

/** The current page, and how many times the visitor has moved between pages. */
export function useRoute() {
  const [place, setPlace] = useState(() => ({ route: readRoute(), moves: 0 }));
  const { route } = place;

  useEffect(() => {
    const onHash = () =>
      setPlace((prev) => {
        const next = readRoute();
        return { route: next, moves: isSamePage(prev.route, next) ? prev.moves : prev.moves + 1 };
      });
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (place.moves > 0) window.scrollTo({ top: 0, behavior: "instant" });
  }, [place.moves]);

  useEffect(() => {
    document.title = titleFor(route);
  }, [route]);

  const dropPersona = useCallback(() => {
    window.history.replaceState(null, "", withoutPersona(window.location.hash));
    setPlace((prev) => ({ ...prev, route: readRoute() }));
  }, []);

  return { ...place, dropPersona };
}
