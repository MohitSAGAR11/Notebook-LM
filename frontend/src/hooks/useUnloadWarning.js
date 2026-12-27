import { useEffect } from "react";

/** Has the browser ask before the tab closes or reloads, only while something would be lost. */
export function useUnloadWarning(isNeeded) {
  useEffect(() => {
    if (!isNeeded) return undefined;
    const warn = (e) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isNeeded]);
}
