import { useLayoutEffect, useRef } from "react";

/**
 * Asks before something is lost. A modal dialog, so the browser keeps focus
 * inside, Escape means "no", and focus goes back to the button that opened it.
 */
export default function ConfirmDialog({ title, children, confirmLabel, cancelLabel, onConfirm, onCancel }) {
  const dialogRef = useRef(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  // "close" also fires for the clean-up above, which may have opened it again.
  const onClosed = () => {
    if (!dialogRef.current?.open) onCancel();
  };

  return (
    <dialog ref={dialogRef} className="pg-dialog" aria-labelledby="confirm-title" onClose={onClosed}>
      <h2 id="confirm-title" className="pg-dialog__title">
        {title}
      </h2>
      <p>{children}</p>
      <div className="pg-actions">
        <button type="button" className="btn btn--orange pg-btn" onClick={onCancel} autoFocus>
          {cancelLabel}
        </button>
        <button type="button" className="btn btn--plate pg-btn" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
