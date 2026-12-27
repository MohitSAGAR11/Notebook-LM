/** A labelled input with its hint and problem tied to it for screen readers. */
export default function Field({ id, label, hint, problem, as: Tag = "input", ...input }) {
  const describedBy = [hint && `${id}-hint`, problem && `${id}-problem`].filter(Boolean).join(" ");
  return (
    <div>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <Tag
        id={id}
        className={`text-field${Tag === "textarea" ? " pg-textarea" : ""}`}
        aria-describedby={describedBy || undefined}
        aria-invalid={problem ? true : undefined}
        {...input}
      />
      {problem && (
        <p id={`${id}-problem`} className="pg-problem">
          {problem}
        </p>
      )}
      {hint && (
        <p id={`${id}-hint`} className="pg-note">
          {hint}
        </p>
      )}
    </div>
  );
}
