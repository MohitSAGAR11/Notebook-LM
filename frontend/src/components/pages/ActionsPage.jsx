import { useRef } from "react";
import { DEMO_NOTICE } from "./actions/actionRules.js";
import DraftEditor from "./actions/DraftEditor.jsx";
import History from "./actions/History.jsx";
import ThreadPicker from "./actions/ThreadPicker.jsx";
import { useReplies } from "./actions/useReplies.js";
import PageHeading from "./shared/PageHeading.jsx";
import { Failed, ResourceView } from "./shared/States.jsx";
import { useRefocus } from "./shared/useRefocus.js";
import "./shared/pages.css";

export default function ActionsPage({ user }) {
  const replies = useReplies();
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
                busy={busy}
                error={error}
                onSave={replies.save}
                onApprove={replies.approve}
                onReject={replies.reject}
              />
            )}
            <History actions={data.actions} currentId={current?.id ?? null} onOpen={replies.open} />
          </>
        )}
      </ResourceView>
    </div>
  );
}
