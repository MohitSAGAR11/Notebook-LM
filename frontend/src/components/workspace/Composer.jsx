import { useLayoutEffect } from "react";
import { SendIcon } from "../ui/Icons";

const MAX_HEIGHT = 180;
const MAX_QUESTION = 2000; // the server refuses anything longer

/** Question box. Enter sends, Shift+Enter adds a line. */
export default function Composer({ value, onChange, onSubmit, isBusy, inputRef }) {
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [value, inputRef]);

  const canSend = value.trim().length > 0 && !isBusy;

  const submit = (e) => {
    e.preventDefault();
    if (canSend) onSubmit();
  };

  return (
    <form className="composer" onSubmit={submit}>
      <label htmlFor="question" className="field-label">
        Your question
      </label>
      <div className="composer__box">
        <textarea
          id="question"
          ref={inputRef}
          rows={1}
          value={value}
          placeholder={isBusy ? "Waiting for the answer…" : "Ask a question"}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
          }}
          maxLength={MAX_QUESTION}
        />
        <button type="submit" className="composer__send" aria-disabled={!canSend} aria-label="Send question">
          <SendIcon size={18} />
        </button>
      </div>
      <p className="composer__hint">
        <kbd>Enter</kbd> to ask, <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line
      </p>
    </form>
  );
}
