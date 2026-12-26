import { useEffect, useRef, useState } from "react";
import { AlertIcon } from "../../ui/Icons";
import ActionButton from "../shared/ActionButton.jsx";
import { Failed } from "../shared/States.jsx";
import Tag from "../shared/Tag.jsx";
import {
  approveConsequence,
  approveLabel,
  audienceLine,
  blockedReason,
  canApprove,
  channelLabel,
  DEMO_NOTICE,
  isDirty,
} from "./actionRules.js";
import Citations from "./Citations.jsx";

function Buttons({ action, text, busy, onSave, onApprove, onReject }) {
  const isBusy = busy !== null;
  const isBlocked = blockedReason(action) !== null;
  return (
    <div className="pg-actions">
      {!isBlocked && (
        <ActionButton
          tone="orange"
          isUnavailable={isBusy || !canApprove(action, text)}
          aria-describedby="approve-consequence"
          onClick={() => onApprove(action, text)}
        >
          {busy === "approve" ? "Approving…" : approveLabel(action)}
        </ActionButton>
      )}
      {!isBlocked && isDirty(action, text) && (
        <ActionButton isUnavailable={isBusy || !text.trim()} onClick={() => onSave(action, text)}>
          {busy === "save" ? "Saving…" : "Save for later"}
        </ActionButton>
      )}
      <ActionButton isUnavailable={isBusy} onClick={() => onReject(action)}>
        {busy === "reject" ? "Rejecting…" : "Reject this draft"}
      </ActionButton>
    </div>
  );
}

function Blocked({ reason }) {
  return (
    <div className="alert">
      <AlertIcon size={18} />
      <div>
        <p className="alert__title">This reply can&apos;t be posted</p>
        <p>{reason}</p>
      </div>
    </div>
  );
}

/**
 * Step 2: read, edit and decide. The textarea holds the only copy of the text,
 * so what gets approved is always what is on screen.
 */
export default function DraftEditor({ action, busy, error, onSave, onApprove, onReject }) {
  const [text, setText] = useState(action.draft);
  const headingRef = useRef(null);
  const blocked = blockedReason(action);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <section className="pg-section" aria-labelledby="draft-title">
      <div className="pg-conflict__head">
        <h2 id="draft-title" className="pg-h2" tabIndex={-1} ref={headingRef}>
          Check the draft
        </h2>
        {action.isSimulated && <Tag tone="lime">{DEMO_NOTICE}</Tag>}
      </div>

      <figure className="pg-quote">
        <figcaption>Replying in {channelLabel(action.channelName)} to</figcaption>
        <blockquote>{action.threadExcerpt || action.question}</blockquote>
      </figure>

      {blocked && <Blocked reason={blocked} />}

      <div>
        <label className="field-label" htmlFor="draft-text">
          Reply text
        </label>
        <textarea
          id="draft-text"
          className="text-field pg-textarea pg-textarea--draft"
          value={text}
          rows={8}
          readOnly={busy !== null || blocked !== null}
          onChange={(e) => setText(e.target.value)}
        />
      </div>

      <div>
        <h3 className="field-label">Documents this draft is based on</h3>
        <Citations citations={action.citations ?? []} />
        {!blocked && <p className="pg-note">{audienceLine(action)}</p>}
      </div>

      {!blocked && (
        <p id="approve-consequence" className="pg-consequence">
          {approveConsequence(action)}
        </p>
      )}
      <Buttons action={action} text={text} busy={busy} onSave={onSave} onApprove={onApprove} onReject={onReject} />
      {error && <Failed title={error.title} error={error.cause} />}
    </section>
  );
}
