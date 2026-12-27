import { useRef, useState } from "react";
import ActionButton from "../shared/ActionButton.jsx";
import { Empty, Loading } from "../shared/States.jsx";
import { useRefocus } from "../shared/useRefocus.js";
import { channelLabel } from "./actionRules.js";

const channelKey = (c) => `${c.sourceId}/${c.id}`;

/** Step 1: choose a channel, then one of its threads. */
export default function ThreadPicker({ channels, isDrafting, isBusy, onDraft, onCancel }) {
  const [picked, setPicked] = useState(null);
  const [threadTs, setThreadTs] = useState(null);
  const submitRef = useRef(null);
  useRefocus(submitRef, isDrafting);

  if (channels.length === 0) {
    return (
      <Empty title="No channels to show">
        You only see Slack channels you belong to. None of them has been synced yet.
      </Empty>
    );
  }

  // Falls back to the first channel, also when a refresh removed the picked one.
  const channel = channels.find((c) => channelKey(c) === picked) ?? channels[0];
  const thread = channel.threads.find((t) => t.ts === threadTs) ?? null;

  const submit = (e) => {
    e.preventDefault();
    if (thread) onDraft({ sourceId: channel.sourceId, channelId: channel.id, threadTs: thread.ts });
  };

  return (
    <form className="pg-form" onSubmit={submit}>
      <div>
        <label className="field-label" htmlFor="action-channel">
          Channel
        </label>
        <select
          id="action-channel"
          className="text-field"
          value={channelKey(channel)}
          disabled={isDrafting}
          onChange={(e) => {
            setPicked(e.target.value);
            setThreadTs(null);
          }}
        >
          {channels.map((c) => (
            <option key={channelKey(c)} value={channelKey(c)}>
              {channelLabel(c.name)}
            </option>
          ))}
        </select>
      </div>

      <fieldset className="pg-threads" disabled={isDrafting}>
        <legend className="field-label">Thread to answer</legend>
        {channel.threads.length === 0 && <p className="pg-note">No threads in {channelLabel(channel.name)} yet.</p>}
        {channel.threads.map((t) => (
          <label key={t.ts} className="pg-thread">
            <input
              type="radio"
              name="thread"
              value={t.ts}
              checked={thread?.ts === t.ts}
              onChange={() => setThreadTs(t.ts)}
            />
            <span className="pg-thread__text">
              <span className="pg-thread__excerpt">{t.excerpt}</span>
              <span className="pg-thread__author">{t.author}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {isDrafting ? (
        <Loading onCancel={onCancel}>Finding the policy and writing a draft…</Loading>
      ) : (
        <>
          <ActionButton ref={submitRef} type="submit" tone="orange" isUnavailable={!thread || isBusy}>
            Draft a reply using our policy
          </ActionButton>
          <p className="pg-note">
            {thread ? "This only writes a draft. Nothing is posted." : "Pick a thread first."}
          </p>
        </>
      )}
    </form>
  );
}
