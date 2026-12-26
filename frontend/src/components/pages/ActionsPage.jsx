import { useRef } from "react";
import { DEMO_NOTICE } from "./actions/actionRules.js";
import DraftEditor from "./actions/DraftEditor.jsx";
import History from "./actions/History.jsx";
import ThreadPicker from "./actions/ThreadPicker.jsx";
import { useReplies } from "./actions/useReplies.js";
import ConfirmDialog from "./shared/ConfirmDialog.jsx";
import PageHeading from "./shared/PageHeading.jsx";
import { Failed, ResourceView } from "./shared/States.jsx";
import { useRefocus } from "./shared/useRefocus.js";
import "./shared/pages.css";

/** @param {{ user: object, draftEdits: object, onDraftEdits: Function }} props unsaved text by action id, held by the app */
export default function ActionsPage({ user, draftEdits, onDraftEdits }) {
  const replies = useReplies({ edits: draftEdits, onEdits: onDraftEdits });
  const { current, busy, error, notice } = replies;
  const noticeRef = useRef(null);
  useRefocus(noticeRef, notice);

  return (
    <div className="pg">
      <PageHeading top="Draft" dim="a reply">
        Pick a question from Slack and get a draft based on your company&apos;s documents. You edit it, and nothing
        is posted until you approve it.
      </PageHeading>
      {user?.isDemo && (
        <p className="pg-banner">
          <strong>{DEMO_NOTICE}.</strong> The channels and people are invented. You can still draft, edit and
          approve to see how it works.
        </p>
      )}

      <ResourceView resource={replies.resource} loading="Loading your channels…" failedTitle="Your channels didn't load">
        {(data) => (
          <>
            <section className="pg-section" aria-labelledby="pick-title">
              <h2 id="pick-title" className="pg-h2">
                Pick a thread
              </h2>
              <ThreadPicker
                channels={data.channels ?? []}
                isDrafting={busy === "draft"}
                isBusy={busy !== null}
                onDraft={replies.draft}
                onCancel={replies.cancel}
              />
            </section>

            {error && !current && <Failed title={error.title} error={error.cause} />}
            <p className={notice ? "pg-banner" : "visually-hidden"} role="status" tabIndex={-1} ref={noticeRef}>
              {notice?.text}
            </p>

            {current && (
              <DraftEditor
                key={current.id}
                action={current}
                text={replies.text}
                busy={busy}
                error={error}
                onEdit={replies.edit}
                onSave={replies.save}
                onApprove={replies.approve}
                onReject={replies.reject}
              />
            )}
            <History
              actions={data.actions}
              currentId={current?.id ?? null}
              edits={draftEdits}
              isBusy={busy !== null}
              onOpen={replies.open}
            />
          </>
        )}
      </ResourceView>

      {replies.isAskingToDiscard && (
        <ConfirmDialog
          title="Discard your changes?"
          confirmLabel="Discard them"
          cancelLabel="Keep editing"
          onConfirm={replies.discard}
          onCancel={replies.keepEditing}
        >
          The draft you have open has text you haven&apos;t saved. Opening another draft would lose it.
        </ConfirmDialog>
      )}
    </div>
  );
}
