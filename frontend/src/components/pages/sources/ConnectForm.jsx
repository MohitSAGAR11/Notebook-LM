import { useRef, useState } from "react";
import ActionButton from "../shared/ActionButton.jsx";
import { Failed } from "../shared/States.jsx";
import { useSubmit } from "../shared/useSubmit.js";

const focusFirstProblem = (form) =>
  requestAnimationFrame(() => form.querySelector('[aria-invalid="true"]')?.focus());

/**
 * Shared behaviour of the two connect forms: validate, send once, clear the
 * secret, report the result. `fields` renders the inputs.
 */
export default function ConnectForm({ blank, read, send, onConnected, submitLabel, fields }) {
  const [values, setValues] = useState(blank);
  const [problems, setProblems] = useState({});
  const [error, setError] = useState(null);
  const { busy, run } = useSubmit();
  const formRef = useRef(null);

  const bind = (name) => ({
    value: values[name],
    problem: problems[name],
    onChange: (e) => {
      const { value } = e.target;
      setValues((prev) => ({ ...prev, [name]: value }));
      setProblems((prev) => ({ ...prev, [name]: undefined }));
    },
  });

  const submit = (e) => {
    e.preventDefault();
    if (busy) return;
    const { problems: found, body } = read(values);
    setProblems(found);
    setError(null);
    if (!body) {
      focusFirstProblem(formRef.current);
      return;
    }
    run(
      "connect",
      async (signal) => {
        const result = await send(body, signal);
        setValues(blank); // keys and tokens don't stay in the page
        onConnected(result);
      },
      setError,
    );
  };

  return (
    <form className="pg-form" onSubmit={submit} ref={formRef} noValidate autoComplete="off">
      {fields(bind, values)}
      <ActionButton type="submit" tone="orange" isUnavailable={busy !== null}>
        {busy ? "Connecting…" : submitLabel}
      </ActionButton>
      {error && <Failed title="That didn't connect" error={error} />}
    </form>
  );
}
