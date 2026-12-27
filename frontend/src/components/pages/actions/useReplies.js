import { useCallback, useEffect, useState } from "react";
import { approveReply, getActions, proposeReply, rejectReply, saveDraft } from "../../../lib/pagesApi.js";
import { useResource } from "../shared/useResource.js";
import { useSubmit } from "../shared/useSubmit.js";
import { isGone, isOpen, isUncertain, outcomeLine, upsertAction } from "./actionRules.js";
import { dropEdit, hasEdits, keepEdit, keepOpenOnly, textOf } from "./draftEdits.js";

const UNCERTAIN = "The connection broke while this was being approved. The list below is being refreshed. Check it before you try again.";

/**
 * State for the Actions page: the list, the open draft and the one running request.
 * Unsaved text is held by the app, so a look at another page doesn't lose it.
 * @param {{ edits: object, onEdits: (change: (edits: object) => object) => void }} drafts
 */
export function useReplies({ edits, onEdits }) {
  const resource = useResource(getActions);
  const { busy, run, cancel } = useSubmit();
  const [currentId, setCurrentId] = useState(null);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const [waiting, setWaiting] = useState(null); // the step that would replace unsaved text

  const { update, reload } = resource;
  const accept = useCallback(
    (action) => {
      update((data) => ({ ...data, actions: upsertAction(data.actions, action) }));
      setCurrentId(isOpen(action) ? action.id : null);
    },
    [update],
  );

  const actions = resource.data?.actions;
  useEffect(() => {
    if (actions) onEdits((all) => keepOpenOnly(all, actions));
  }, [actions, onEdits]);

  /** The draft stays open unless it no longer exists or was decided elsewhere. */
  const fail = (title, cause) => {
    setError({ title, cause });
    if (!isGone(cause)) return;
    setCurrentId(null);
    reload();
  };

  const submit = (name, title, task, onError) => {
    setError(null);
    setNotice(null);
    return run(name, task, onError ?? ((cause) => fail(title, cause)));
  };

  const current = actions?.find((a) => a.id === currentId && isOpen(a)) ?? null;
  const isUnsaved = current !== null && hasEdits(edits, current);

  /** Runs a step that replaces the open draft, after asking when that would lose text. */
  const replaceDraft = (step) => {
    if (isUnsaved) setWaiting(() => step);
    else step();
  };
  const discard = () => {
    setWaiting(null);
    waiting();
  };
  const keepEditing = () => setWaiting(null);

  const draft = (thread) =>
    replaceDraft(() =>
      submit("draft", "No draft this time", async (signal) => {
        const { action } = await proposeReply(thread, signal);
        if (isUnsaved) onEdits((all) => dropEdit(all, current.id)); // not before the new draft is there
        accept(action);
      }),
    );

  const decide = (name, title, send, onError) =>
    submit(
      name,
      title,
      async (signal) => {
        const { action } = await send(signal);
        accept(action);
        onEdits((all) => dropEdit(all, action.id)); // the server has the text now
        setNotice({ status: action.status, text: outcomeLine(action) });
      },
      onError,
    );

  const save = (action, text) =>
    decide("save", "The draft wasn't saved", (signal) => saveDraft(action.id, text, signal));

  const approve = (action, text) =>
    decide("approve", "This wasn't approved", (signal) => approveReply(action.id, text, signal), (cause) => {
      if (!isUncertain(cause)) {
        fail("This wasn't approved", cause);
        return;
      }
      // It may have been posted. Close the draft so nobody approves it twice by reflex.
      setError({ title: "We don't know if this was posted", cause: new Error(UNCERTAIN, { cause }) });
      setCurrentId(null);
      reload();
    });

  const reject = (action) =>
    decide("reject", "This wasn't rejected", (signal) => rejectReply(action.id, signal));

  const open = (id) =>
    replaceDraft(() => {
      setError(null);
      setNotice(null);
      if (isUnsaved) onEdits((all) => dropEdit(all, current.id));
      setCurrentId(id);
    });

  const edit = (action, text) => onEdits((all) => keepEdit(all, action, text));
  const text = current && textOf(edits, current);

  return {
    resource, busy, cancel, current, text, notice, error, draft, edit, save, approve, reject, open,
    isAskingToDiscard: waiting !== null, discard, keepEditing,
  };
}
