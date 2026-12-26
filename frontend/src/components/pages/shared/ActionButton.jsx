/**
 * A button that stays focusable while it can't be used. A real `disabled`
 * drops keyboard focus to the top of the page the moment it is applied.
 */
export default function ActionButton({ tone = "plate", isSmall, isUnavailable = false, onClick, ref, children, ...rest }) {
  return (
    <button
      type="button"
      ref={ref}
      className={`btn btn--${tone} pg-btn${isSmall ? " btn--small" : ""}`}
      aria-disabled={isUnavailable || undefined}
      onClick={(e) => {
        if (isUnavailable) e.preventDefault(); // also stops a form submit
        else onClick?.(e);
      }}
      {...rest}
    >
      {children}
    </button>
  );
}
