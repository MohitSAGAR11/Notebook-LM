import { useEffect, useRef } from "react";

/**
 * When `value` changes and the focused control has just left the page, move
 * focus to `ref` so keyboard and screen reader users keep their place.
 */
export function useRefocus(ref, value) {
  const seenRef = useRef(value);
  useEffect(() => {
    if (seenRef.current === value) return;
    seenRef.current = value;
    const focused = document.activeElement;
    if (!focused || focused === document.body) ref.current?.focus();
  }, [ref, value]);
}
