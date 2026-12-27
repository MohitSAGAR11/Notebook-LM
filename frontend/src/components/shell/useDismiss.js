import { useEffect, useRef } from "react";

/** Closes an open panel on Escape and on a click outside it. */
export function useDismiss(isOpen, close) {
  const boxRef = useRef(null);
  const toggleRef = useRef(null);
  useEffect(() => {
    if (!isOpen) return undefined;
    const onPointer = (e) => !boxRef.current?.contains(e.target) && close();
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      close();
      toggleRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [isOpen, close]);
  return { boxRef, toggleRef };
}
