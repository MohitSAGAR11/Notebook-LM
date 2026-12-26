import { useEffect, useRef } from "react";

/**
 * When `value` changes and the focused control has just left the page, move
 * focus to `ref` so keyboard and screen reader users keep their place.
 * @param {FocusOptions} [options] must be stable
 */
export function useRefocus(ref, value, options) {
  const seenRef = useRef(value);
  useEffect(() => {
    if (seenRef.current === value) return;
    seenRef.current = value;
    const focused = document.activeElement;
    if (!focused || focused === document.body) ref.current?.focus(options);
  }, [ref, value, options]);
}
